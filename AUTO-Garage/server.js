require("dotenv").config();
const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, "auto-garage.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 email TEXT NOT NULL UNIQUE,
 password_hash TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('Fondator','Admin','Membru')),
 active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS customers (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL, phone TEXT, email TEXT, notes TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS vehicles (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
 brand TEXT NOT NULL, model TEXT NOT NULL, year INTEGER, plate TEXT,
 vin TEXT, engine TEXT, mileage INTEGER,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS repairs (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
 title TEXT NOT NULL, description TEXT, status TEXT NOT NULL DEFAULT 'În așteptare',
 cost REAL NOT NULL DEFAULT 0, assigned_to INTEGER REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS appointments (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
 vehicle_id INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
 scheduled_at TEXT NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'Programată',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS parts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL, code TEXT, quantity INTEGER NOT NULL DEFAULT 0,
 unit_price REAL NOT NULL DEFAULT 0, min_quantity INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS invoices (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
 repair_id INTEGER REFERENCES repairs(id) ON DELETE SET NULL,
 number TEXT NOT NULL UNIQUE, amount REAL NOT NULL,
 status TEXT NOT NULL DEFAULT 'Neachitată',
 issued_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS activity_logs (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 action TEXT NOT NULL, details TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);

const founderEmail = process.env.FOUNDER_EMAIL;
const founderPassword = process.env.FOUNDER_PASSWORD;
if (founderEmail && founderPassword && !db.prepare("SELECT id FROM users WHERE role='Fondator'").get()) {
  const hash = bcrypt.hashSync(founderPassword, 12);
  db.prepare("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,'Fondator')")
    .run(process.env.FOUNDER_NAME || "Fondator", founderEmail.toLowerCase(), hash);
  console.log("Contul Fondator a fost creat din variabilele .env.");
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "200kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(session({
  name: "ag.sid",
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, "public")));
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });

function logAction(userId, action, details="") {
  db.prepare("INSERT INTO activity_logs(user_id,action,details) VALUES(?,?,?)").run(userId || null, action, details);
}
function auth(req,res,next) {
  if (!req.session.user) return res.status(401).json({ error: "Trebuie să te autentifici." });
  const fresh = db.prepare("SELECT id,name,email,role,active FROM users WHERE id=?").get(req.session.user.id);
  if (!fresh || !fresh.active) { req.session.destroy(()=>{}); return res.status(401).json({error:"Cont dezactivat."}); }
  req.session.user = fresh;
  next();
}
function roles(...allowed) {
  return (req,res,next) => {
    if (!req.session.user || !allowed.includes(req.session.user.role)) return res.status(403).json({error:"Nu ai permisiunea necesară."});
    next();
  };
}
function safeError(res, err) {
  console.error(err);
  res.status(400).json({error:"Operațiunea nu a putut fi efectuată. Verifică datele introduse."});
}
app.get("/api/health", (req,res)=>res.json({ok:true,app:"AUTO Garage"}));
app.post("/api/login", loginLimiter, (req,res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const user = db.prepare("SELECT * FROM users WHERE email=? AND active=1").get(email);
  if (!user || !bcrypt.compareSync(password,user.password_hash)) return res.status(401).json({error:"Email sau parolă incorectă."});
  req.session.regenerate(err => {
    if (err) return res.status(500).json({error:"Eroare de sesiune."});
    req.session.user = {id:user.id,name:user.name,email:user.email,role:user.role,active:user.active};
    logAction(user.id,"Autentificare");
    res.json({user:req.session.user});
  });
});
app.post("/api/logout", auth, (req,res)=>{ logAction(req.session.user.id,"Deconectare"); req.session.destroy(()=>res.json({ok:true})); });
app.get("/api/me", auth, (req,res)=>res.json({user:req.session.user}));

app.get("/api/dashboard", auth, (req,res)=>{
  const count = (table, where="") => db.prepare(`SELECT COUNT(*) n FROM ${table} ${where}`).get().n;
  res.json({
    customers:count("customers"), vehicles:count("vehicles"),
    openRepairs:count("repairs","WHERE status NOT IN ('Finalizată','Anulată')"),
    appointments:count("appointments","WHERE status='Programată'"),
    lowStock:count("parts","WHERE quantity <= min_quantity"),
    recent:db.prepare(`SELECT l.id,l.action,l.details,l.created_at,u.name user_name FROM activity_logs l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 8`).all()
  });
});

const resources = {
 customers: {table:"customers", fields:["name","phone","email","notes"], required:["name"], roles:["Fondator","Admin","Membru"]},
 vehicles: {table:"vehicles", fields:["customer_id","brand","model","year","plate","vin","engine","mileage"], required:["customer_id","brand","model"], roles:["Fondator","Admin","Membru"]},
 repairs: {table:"repairs", fields:["vehicle_id","title","description","status","cost","assigned_to"], required:["vehicle_id","title"], roles:["Fondator","Admin","Membru"]},
 appointments: {table:"appointments", fields:["customer_id","vehicle_id","scheduled_at","reason","status"], required:["customer_id","scheduled_at"], roles:["Fondator","Admin"]},
 parts: {table:"parts", fields:["name","code","quantity","unit_price","min_quantity"], required:["name"], roles:["Fondator","Admin"]},
 invoices: {table:"invoices", fields:["customer_id","repair_id","number","amount","status"], required:["customer_id","number","amount"], roles:["Fondator","Admin"]}
};
for (const [key, cfg] of Object.entries(resources)) {
  app.get(`/api/${key}`, auth, (req,res)=>{
    let sql = `SELECT * FROM ${cfg.table} ORDER BY id DESC LIMIT 500`;
    if (key==="vehicles") sql = `SELECT v.*,c.name customer_name FROM vehicles v JOIN customers c ON c.id=v.customer_id ORDER BY v.id DESC LIMIT 500`;
    if (key==="repairs") sql = `SELECT r.*,v.brand,v.model,v.plate,u.name assigned_name FROM repairs r JOIN vehicles v ON v.id=r.vehicle_id LEFT JOIN users u ON u.id=r.assigned_to ORDER BY r.id DESC LIMIT 500`;
    if (key==="appointments") sql = `SELECT a.*,c.name customer_name,v.brand,v.model FROM appointments a JOIN customers c ON c.id=a.customer_id LEFT JOIN vehicles v ON v.id=a.vehicle_id ORDER BY a.id DESC LIMIT 500`;
    res.json(db.prepare(sql).all());
  });
  app.post(`/api/${key}`, auth, (req,res)=>{
    if (!cfg.roles.includes(req.session.user.role)) return res.status(403).json({error:"Acces interzis."});
    try {
      const body=req.body || {};
      for (const f of cfg.required) if (body[f]===undefined || String(body[f]).trim()==="") return res.status(400).json({error:`Câmp obligatoriu: ${f}`});
      const fields=cfg.fields.filter(f=>body[f]!==undefined);
      if (!fields.length) return res.status(400).json({error:"Nu există date de salvat."});
      const vals=fields.map(f=>body[f] === "" ? null : body[f]);
      const result=db.prepare(`INSERT INTO ${cfg.table} (${fields.join(",")}) VALUES (${fields.map(()=>"?").join(",")})`).run(...vals);
      logAction(req.session.user.id,`Adăugare ${key}`,`ID ${result.lastInsertRowid}`);
      res.json({id:result.lastInsertRowid,ok:true});
    } catch(e){safeError(res,e);}
  });
}
app.patch("/api/repairs/:id/status", auth, (req,res)=>{
  const allowed=["În așteptare","În lucru","Finalizată","Anulată"];
  if (!allowed.includes(req.body.status)) return res.status(400).json({error:"Status invalid."});
  db.prepare("UPDATE repairs SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(req.body.status,req.params.id);
  logAction(req.session.user.id,"Actualizare reparație",`ID ${req.params.id}: ${req.body.status}`);
  res.json({ok:true});
});
app.post("/api/users", auth, roles("Fondator"), (req,res)=>{
  const {name,email,password,role}=req.body;
  if (!name || !email || !password || !["Admin","Membru"].includes(role)) return res.status(400).json({error:"Completează numele, emailul, parola și rolul Admin sau Membru."});
  if (String(password).length<10) return res.status(400).json({error:"Parola trebuie să aibă cel puțin 10 caractere."});
  try {
    const hash=bcrypt.hashSync(password,12);
    const result=db.prepare("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,?)").run(name.trim(),email.trim().toLowerCase(),hash,role);
    logAction(req.session.user.id,"Creare utilizator",`${email} (${role})`);
    res.json({id:result.lastInsertRowid,ok:true});
  } catch(e){safeError(res,e);}
});
app.get("/api/users", auth, roles("Fondator","Admin"), (req,res)=>{
  res.json(db.prepare("SELECT id,name,email,role,active,created_at FROM users ORDER BY id").all());
});
app.patch("/api/users/:id/active", auth, roles("Fondator"), (req,res)=>{
  if (Number(req.params.id)===req.session.user.id) return res.status(400).json({error:"Nu îți poți dezactiva propriul cont."});
  db.prepare("UPDATE users SET active=? WHERE id=?").run(req.body.active?1:0,req.params.id);
  logAction(req.session.user.id,"Modificare utilizator",`ID ${req.params.id}`);
  res.json({ok:true});
});
app.get("/api/logs", auth, roles("Fondator","Admin"), (req,res)=>{
  res.json(db.prepare(`SELECT l.*,u.name user_name FROM activity_logs l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 200`).all());
});
app.use("/api", (err,req,res,next)=>{ console.error(err); res.status(500).json({error:"Eroare internă."}); });
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`AUTO Garage rulează la http://localhost:${PORT}`));
