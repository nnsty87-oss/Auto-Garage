# AUTO Garage

Panel web de administrare pentru un service auto. Interfață în limba română, temă dark și roluri Fondator / Admin / Membru.

## Cerințe
- Node.js 20 LTS sau mai nou
- npm

## Instalare pe Windows
1. Instalează Node.js de pe https://nodejs.org/ (versiunea LTS).
2. Deschide folderul `AUTO-Garage` în Visual Studio Code.
3. Deschide Terminal > New Terminal.
4. Rulează `npm install`.
5. Copiază `.env.example` în `.env`.
6. Editează `.env`: schimbă `SESSION_SECRET`, `FOUNDER_EMAIL` și `FOUNDER_PASSWORD`. Parola Fondatorului trebuie să aibă minimum 10 caractere.
7. Rulează `npm start`.
8. Deschide `http://localhost:3000`.

## Roluri
- **Fondator**: acces complet; poate crea conturi Admin și Membru și poate vedea jurnalul.
- **Admin**: gestionează clienți, vehicule, reparații, programări, piese și facturi; poate vedea utilizatorii și jurnalul.
- **Membru**: poate consulta și adăuga înregistrări operaționale și poate vedea dashboardul.

## Baza de date
SQLite este creată automat la prima pornire în `data/auto-garage.db`. Tabelele sunt inițializate automat.

## Important înainte de publicarea pe internet
Acesta este un starter funcțional pentru dezvoltare locală, nu o instalare gata securizată pentru producție. Înainte de expunerea publică:
- folosește HTTPS;
- setează `NODE_ENV=production` și un `SESSION_SECRET` puternic;
- înlocuiește MemoryStore-ul implicit al sesiunilor cu un store persistent;
- adaugă backup automat pentru baza de date;
- verifică cerințele legale pentru facturare și protecția datelor;
- limitează accesul la contul Fondator și nu distribui parola acestuia.

Nu există utilizatori sau parole implicite în cod: primul cont Fondator se creează din variabilele din `.env`.
