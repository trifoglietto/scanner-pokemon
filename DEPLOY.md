# Scanner carte Pokémon v4: utenti, accesso e deploy gratuito

Sito statico su **GitHub Pages** + database e login su **Supabase** (piano gratuito).
Tutta la scansione (OCR) resta nel browser del telefono. Sul server vanno solo utenti e collezioni.

## Provarla subito in locale (senza account)
Doppio clic su `Avvia webapp v4 (Windows).bat`, poi apri l'indirizzo mostrato.
Con `config.js` vuoto parte in **modalità demo**: utente `admin`, password `admin`, ma utenti e carte restano **solo in quel browser** e **non sono protetti**. Serve solo per provare.

## Mettere online (una volta sola, circa 15 minuti)

### 1. Supabase
1. Crea un account su supabase.com e un nuovo progetto gratuito (scegli una regione europea e una password per il database, che puoi dimenticare).
2. Menu **Authentication → Sign In / Providers → Email**: disattiva **Confirm email** e, in **Authentication → Sign In / Providers** (o "User Signups"), disattiva **Allow new users to sign up**. Così nessuno può registrarsi da solo: gli utenti li crei tu dalla scheda *Utenti*.
3. Menu **SQL Editor → New query**: incolla tutto `supabase/schema.sql` e premi **Run**. Crea tabelle, permessi e l'utente `admin` / `admin`.
4. Menu **Project Settings → API**: copia **Project URL** e la chiave **anon public**.

### 2. Configurazione
Apri `config.js` e incolla i due valori tra le virgolette. La chiave *anon* è fatta per stare nel sito: la sicurezza è nelle regole del database (RLS), non nella chiave. **Non mettere mai la chiave `service_role`.**

### 3. GitHub Pages
1. Crea un repository GitHub e carica **il contenuto di questa cartella** (index.html, backend.js, config.js, engine.js, sw.js, data/ ecc.).
2. **Settings → Pages → Build and deployment → Deploy from a branch → main / (root)**.
3. Dopo un minuto il sito è su `https://<tuo-utente>.github.io/<repo>/`. Essendo https, **la fotocamera nell'app funziona senza certificati**.

### 4. Primo accesso (subito!)
Apri il sito, entra con `admin` / `admin`: l'app ti obbliga a scegliere una nuova password e ti mostra gli **8 codici di recupero**. Salvali. Fino a quel momento chiunque conosca l'indirizzo potrebbe entrare come admin: fallo appena il sito è online.

## Ruoli
- **Admin**: vede la scheda *Utenti*; crea utenti, cambia ruolo, reimposta password, elimina utenti. Deve restare sempre almeno un admin.
- **Utente**: scansiona e gestisce solo la propria collezione (aggiungere, modificare variante/quantità, eliminare).

## Password dimenticata
- **Con un codice di recupero**: *Password dimenticata?* nella schermata di accesso → nome utente + un codice + nuova password. Ogni codice vale una volta. Dopo 5 tentativi sbagliati c'è un blocco di 15 minuti.
- **Senza codici**: un admin reimposta la password dalla scheda *Utenti*; l'utente dovrà sceglierne una nuova al prossimo accesso.
- Se perdi la password dell'**unico** admin e tutti i codici: da Supabase, *SQL Editor*, esegui `select public._create_user('admin2','scegli-una-password','admin',true);`

Non c'è recupero via email: i nomi utente non sono indirizzi veri (internamente sono `nome@scanner.local`), così non serve configurare un servizio di posta.

## Aggiornamento automatico delle carte giocate
Il file `.github/workflows/aggiorna-dati.yml` aggiorna `data/meta.json` il 1 e il 15 di ogni mese. GitHub non permette di crearlo da certi strumenti: se non c'è nel repository, crea a mano la cartella `.github/workflows/` e copiaci il file. Nel repository abilita **Settings → Actions → General → Workflow permissions → Read and write**.

## Limiti da sapere
- Il piano gratuito di Supabase mette in pausa i progetti inattivi per 7 giorni: al primo accesso dopo la pausa va riattivato dalla dashboard (i dati restano).
- Le foto delle carte non vengono salvate: si salva il link all'immagine del database delle carte.
- Gli utenti sono creati scrivendo direttamente nelle tabelle di Supabase Auth. Se un aggiornamento di Supabase cambiasse quelle tabelle, la creazione utenti potrebbe richiedere un ritocco a `schema.sql`.
