# Easyfit

PWA mobile-first per generare e registrare workout personali con il minimo numero di scelte.

## Avvio

```bash
npm install
npm run dev
```

Build di produzione:

```bash
npm run build
npm run preview
```

La build viene generata in `docs/`, pronta per GitHub Pages. Nelle impostazioni
del repository seleziona **Deploy from a branch**, il branch desiderato e la
cartella **/docs**.

Ogni build genera automaticamente una versione del service worker a partire
dagli asset pubblicati. L’app controlla gli aggiornamenti all’avvio, al ritorno
in primo piano, al ripristino della rete e ogni 30 minuti. Quando una nuova
versione è pronta mostra **Aggiorna ora**: la pressione attiva la versione e
ricarica l’app, conservando profilo, storico e workout salvati. In Impostazioni
è disponibile anche **Controlla aggiornamenti**. Per rendere disponibili le
modifiche sul sito occorre pubblicare la nuova cartella `docs/` su GitHub Pages.

Verifica del motore:

```bash
npm test
```

Editor del catalogo (solo sviluppo locale, non incluso nella PWA):

```bash
npm run catalog:editor
```

Apri `http://127.0.0.1:4178`. Lo strumento permette di cercare nell'intero
dataset Wger, approvare o escludere esercizi, correggere metadati e guide, quindi
rigenerare gli asset offline. I dettagli del flusso sono in
`tools/catalog-editor/README.md`.

## Come viene generato un workout

Il motore locale v51 separa due decisioni:

1. **Exercise selector** — filtra per attrezzatura e preferenze globali. Soltanto gli ID Wger presenti nel registro revisionato manualmente possono entrare nel generatore: non esiste classificazione tramite parole nel nome. Ogni esercizio approvato deve avere una guida inglese valida; l'immagine è facoltativa e, quando disponibile, viene inclusa nel bundle con attribuzione e licenza separate. Tutte le varianti revisionate restano disponibili sia alla generazione sia alla sostituzione. Il motore costruisce una coda completa di famiglie e gruppi compatibili, ordinata dal maggior bisogno al minore usando stimolo mancante, frequenza e recenza. Poi percorre la coda e inserisce esercizi finché entra nel tempo disponibile, saltando soltanto candidati incompatibili con attrezzatura, esclusioni, duplicati o vincoli di composizione. Non tronca più preventivamente le urgenze a due famiglie. Spinte e tirate orizzontali e verticali hanno slot distinti, così come hinge e hip thrust. La copertura usa le esecuzioni dirette di ciascun movimento, oltre alla dose muscolare condivisa. Fino a 30 minuti entra al massimo un primario per le gambe; nelle sedute più lunghe possono entrarne due. Isolamenti e polpacci non consumano questi slot. Non esistono split selezionabili e non viene chiesto quanti giorni a settimana l’utente intenda allenarsi.
2. **Prescription** — distribuisce la dose mobile a decadimento graduale sulle esposizioni ancora necessarie. Il modulo `src/engine/progression.js` decide insieme carico e ripetizioni usando le serie dell’ultima seduta e, nel ricalcolo esplicito, le ultime tre esposizioni precedenti entro 21 giorni. Le stime salvate del massimale alimentano lo storico; non sovrascrivono gli obiettivi. La progressione richiede che tutte le serie raggiungano le ripetizioni prescritte. Per gli esercizi con pesi devono essere rispettati anche il carico e il RIR. A corpo libero, ripetizioni extra possono far avanzare il target anche con RIR basso o mancante. Se un obiettivo non è raggiunto viene mantenuto, salvo ricalcolo esplicito. L’avviso a fine esercizio compare solo se il volume complessivo è inferiore al 90% del previsto (kg × reps con carichi, reps senza carico), anche con serie completate fuori ordine. Un deficit isolato di reps o RIR non apre la scelta quando il volume totale rientra nella tolleranza del 10%. La pianificazione distingue i movimenti complementari anche quando hanno muscoli principali diversi. Le esposizioni dirette decadono nella stessa finestra mobile di 21 giorni; la data dell’ultima esecuzione rimane disponibile per 90 giorni, così anche a cadenze sparse un movimento trascurato torna prioritario. Anteprime, serie saltate e lavoro insufficiente non coprono un movimento. Se la dose muscolare condivisa è già coperta, un movimento senza lavoro diretto da almeno sette giorni può ricevere una dose minima di mantenimento. Ogni blocco di esercizi dura 8 settimane di calendario a partire dalla prima seduta completata con lavoro valido. In **Impostazioni → Rotazione degli esercizi** si può scegliere una durata tra 4 e 16 settimane, applicata alle prossime schede anche usando lo storico già registrato. Gli accessori per bicipiti e tricipiti vengono confrontati globalmente sulla dose residua. Un multiarticolare generato mantiene almeno due serie salvo override esplicito. La durata scelta è indicativa e ammette fino a sette minuti di tolleranza. I workout attivi creati da un engine precedente vengono migrati conservando tempi, valori manuali e qualunque serie già completata. Lo stile scelto dall'utente definisce RIR, serie e pause differenti per multiarticolari ad alta fatica, multiarticolari stabili e isolamenti.

Il volume usa serie equivalenti senza falsa precisione: una serie vale `1` per il muscolo direttamente allenato, `0,5` per un sinergista significativo e `0,25` per un contributo secondario minore revisionato. Per l’ipertrofia il target desiderato iniziale è 8 serie equivalenti e può adattarsi persistentemente nel range 6–10. Per ogni gruppo muscolare l’app calcola anche un target operativo raggiungibile dalla cadenza osservata, dalla composizione possibile, dalla durata, dallo stile, dal livello, dal rientro dopo una pausa e dagli override specifici dell’esercizio. Un miglioramento conferma la dose corrente; l'aumento richiede almeno tre esposizioni primarie, aderenza alta, un plateau misurabile e almeno 21 giorni dall'ultima variazione. Non esiste una quota settimanale rigida: stimolo e frequenza mantengono una memoria a decadimento graduale di 21 giorni. La priorità muscolare usa esclusivamente deficit di dose, frequenza recente e tempo dall’ultimo stimolo. Non esiste più una stima del recupero muscolare e nessun esercizio può essere escluso da una presunta prontezza. Dopo più di dieci giorni di pausa si attiva comunque un rientro prudente con massimo due serie per esercizio.

La durata impone anche un tetto semplice al numero di esercizi: massimo 3 fino a 30 minuti, 6 a 45 minuti, 7 a 60 minuti e 8 oltre i 60. La stima non usa più un costo fisso per esercizio: parte dalle serie effettivamente prescritte e somma setup, transizioni, ripetizioni, rallentamento atteso vicino al cedimento e recuperi fra le serie. Setup, velocità media e recupero dipendono dalla classe dell'esercizio e dallo stile; se il totale non entra nel tempo scelto, il motore riduce le serie non ancora inserite oppure scarta quell'esercizio.

Durante il workout viene mostrato anche il tempo reale della sessione. Le pause esplicite vengono sottratte e la durata effettiva viene salvata nello storico e nei backup. Il recupero usa un vero conto alla rovescia nel banner compatto con barra residua e alla scadenza emette due beep ad alto volume con vibrazione opzionale. La Web Notifications API non espone un cronometro dinamico nativo: per non fingere il countdown con un orario assoluto e non occupare stabilmente lo spazio delle notifiche multimediali, Easyfit non pubblica più una notifica persistente durante il recupero. Se il permesso è concesso invia soltanto un avviso silenzioso alla scadenza e chiude le vecchie notifiche di recupero. Un browser può ritardare l'avviso quando la PWA è completamente sospesa. Alla conclusione appare un riepilogo animato con durata, serie, ripetizioni, volume esterno, aderenza al RIR e nuovi riferimenti prestativi.

La composizione limita anche la fatica sistemica: fino a 30 minuti riserva prima gli slot a 2 movimenti primari e solo dopo aggiunge 1 accessorio; sotto i 60 minuti usa almeno 2 primari, mentre da 60 minuti ne usa 3. Il tetto assoluto resta 3. Se la dose adattiva dei movimenti base è già coperta, viene usata una dose minima di mantenimento del successivo movimento urgente: gli isolamenti non possono quindi occupare tutta una scheda breve. Gli accessori vengono confrontati globalmente usando dose residua e copertura diretta del loro pattern: leg curl, leg extension, alzate laterali e posteriori, core e polpacci possono entrare anche senza il primario della loro famiglia. Una serie di hinge non conta come esposizione diretta al leg curl; una serie di panca non conta come press verticale. Rimane la precedenza ai movimenti primari nella composizione. Se non esiste alcun accessorio compatibile, un terzo primario meno urgente è consentito invece di restituire una scheda da due esercizi. Quando il tempo lo consente, il motore completa almeno tre esercizi compatibili; anche gli inserimenti di mantenimento rispettano la tolleranza di sette minuti. Il carico pianificato viene aggiornato dopo ogni scelta, così le scelte successive vedono lo stimolo già assegnato. Se cambia un’impostazione che influenza la prescrizione, la scheda pronta viene rigenerata automaticamente. Il refresh usa la stessa coda completa e gli stessi vincoli. Dopo ogni generazione o refresh l’utente può aggiungere un esercizio compatibile oppure rimuoverlo dal menu della relativa scheda.

La schermata Stimolo mostra per ogni gruppo dose coperta, ultimo allenamento e priorità effettivamente usata dal generatore. Non contiene più punteggi di recupero né correzioni soggettive “più affaticato/più fresco”.

Non esistono più Focus exercises configurabili. Il ranking conserva continuità per quattro esposizioni per misurare il progresso, ma in multifrequenza non ripete lo stesso accessorio entro sette giorni se esiste qualunque altra opzione compatibile: l'alternanza non è quindi bloccata dalla mancanza di una variante quasi identica. Se non esiste un'alternativa utilizzabile, la ripetizione resta consentita. In seguito il vantaggio di continuità decade e una variante può entrare naturalmente. Lo storico e le schede Progressi seguono gli esercizi ricorrenti ricavati dai dati reali, senza stato parallelo da sincronizzare.

Nei grafici di progressione, gli esercizi caricati usano l’e1RM stimato da peso, ripetizioni e RIR. Per il corpo libero la capacità viene invece stimata come ripetizioni completate più RIR registrato: fare le stesse ripetizioni con più margine viene così riconosciuto come progresso.

Le regole derivano dal [position stand ACSM 2026](https://pubmed.ncbi.nlm.nih.gov/41843416/), dalla [meta-regressione dose-risposta su volume e frequenza](https://pubmed.ncbi.nlm.nih.gov/41343037/), dalla [meta-analisi full body vs split](https://pubmed.ncbi.nlm.nih.gov/38595233/) e dalle [meta-regressioni sulla prossimità al cedimento](https://pubmed.ncbi.nlm.nih.gov/38970765/). La letteratura non dimostra che una split sia intrinsecamente superiore a parità di volume: Easyfit usa la multifrequenza per distribuire meglio il lavoro, mantenere alta la qualità delle serie e non lasciare un gruppo scoperto per un’intera settimana.

Queste fonti orientano le regole, ma target, pesi del ranking e copertura dei movimenti restano un modello euristico dell’app: non sono un algoritmo clinicamente validato. La copertura separata evita esclusioni strutturali, senza imporre tutti i movimenti in ogni singola seduta. Il catalogo comprende anche la Push Press con manubri, classificata ad alta fatica con progressione distinta dalla Shoulder Press senza slancio.

La conversione del massimale resta una scelta operativa, non una presunta superiorità fisiologica: studi controllati mostrano che [progredire nelle ripetizioni o nel carico](https://pubmed.ncbi.nlm.nih.gov/36199287/) produce adattamenti simili, con un possibile piccolo vantaggio specifico della progressione di carico per la forza. Per il RIR, [1–2 RIR e cedimento hanno prodotto ipertrofia simile](https://pubmed.ncbi.nlm.nih.gov/38393985/) nello studio disponibile, mentre il cedimento ha causato più perdita di ripetizioni e fatica acuta.

## Carico, ripetizioni e RIR

- La prima volta che compare un esercizio con carico esterno, Easyfit chiede il peso all’utente: non esistono kg iniziali predefiniti.
- Ogni esercizio ha un intervallo sensato per l’obiettivo: forza `3–6` o `6–10`, ipertrofia `8–12` o `10–15`, forma fisica `10–15` o `12–20`, distinguendo multiarticolari e accessori.
- Completare tutte le serie alle reps e al RIR prescritti fa avanzare esattamente di un livello di ripetizioni allo stesso peso (`10 → 11 → 12`). Superare molto il volume oppure terminare l’ultima serie con più RIR aggiorna anche il massimale, ma l'e1RM non può saltare livelli della doppia progressione. Solo quando tutte le serie raggiungono il limite alto al RIR richiesto viene provato il più piccolo carico superiore dichiarato dall’utente, purché il salto non superi il 10% e consenta ancora il minimo; dopo l'aumento il target riparte sempre dal limite basso, per esempio `12 → più peso × 8`, mai da 9 per una stima teorica.
- Quando l’ultima serie produce meno volume di quello prescritto, Easyfit chiede se ridurre la prossima prescrizione o considerare il risultato come stanchezza occasionale. La seconda scelta conserva esattamente il massimale e ripropone carico e ripetizioni precedenti; la decisione resta salvata anche dopo un reload.
- A parità di carico e RIR, quando tutte le serie riescono, il target comune è il primo intero sopra la media delle ripetizioni eseguite, entro il tetto previsto. A corpo libero, se tutte le serie raggiungono il target e qualcuna lo supera, con RIR a zero, sotto target o mancante il target comune è la media eseguita arrotondata per eccesso. Se aumenta il numero di serie, le reps restano ferme. Obiettivi precedenti diversi vengono ricondotti al livello più basso; la scelta esplicita di mantenimento conserva invece le singole prescrizioni quando il numero di serie è invariato.
- Il ricalcolo esplicito e i cambi di carico o sforzo usano la capacità più bassa delle serie confrontabili al carico di lavoro. Al carico già eseguito le reps sostenibili si ricavano direttamente da ripetizioni e RIR registrati. Si riducono prima le reps, mantenendo il peso fino a 6 ripetizioni anche sotto il range nominale, salvo un minimo personalizzato; solo sotto questa soglia si sceglie un peso disponibile inferiore, ripartendo dal minimo nominale. Un calo isolato conserva il livello dimostrato nelle ultime tre esposizioni precedenti entro 21 giorni, a parità di carico, con almeno il numero di serie richiesto e RIR adeguato. Due cali consecutivi confrontabili consentono la riduzione senza bloccarla su una prestazione passata. Senza un peso adeguato viene richiesta calibrazione.
- Il riepilogo di fine workout confronta ogni esercizio con il suo storico: mostra variazioni della capacità stimata, record personali, miglioramenti, regressioni, prescrizioni mantenute e variazione del volume rispetto all’ultima esposizione. I conteggi operativi di serie e ripetizioni non vengono usati come statistiche celebrative.
- Se un peso già eseguito viene rimosso dall’inventario, sceglie un carico disponibile inferiore e mantiene le ripetizioni; non aumenta mai peso e ripetizioni nello stesso passaggio. Se esistono soltanto salti superiori non sicuri, richiede una nuova calibrazione.
- In onboarding e Impostazioni si indicano manualmente i kg realmente disponibili per manubrio, kettlebell e bilanciere/EZ; non vengono inseriti preset. Macchine e cavi imparano invece i carichi separatamente per ciascun esercizio, perché stack diversi non condividono necessariamente gli stessi scatti. Un carico nuovo registrato durante il workout viene aggiunto all’inventario corretto.
- Ogni serie conserva separatamente ripetizioni e peso prescritti e valori realmente eseguiti. Il RIR viene chiesto una sola volta, al completamento dell’esercizio, ma resta modificabile su qualsiasi serie.
- Peso e ripetizioni sono modificabili con un campo che seleziona l'intero valore al tocco; la conferma propaga la modifica soltanto alle serie successive non ancora completate. Serie aggiuntive possono essere inserite fino a un massimo di sei e l'ultima serie non completata può essere rimossa senza alterare lo storico già registrato.
- L'utente sceglie uno stile unico: **Essenziale intenso** usa due serie sui multiarticolari e tre sugli accessori molto vicine al limite, **Equilibrato** distribuisce lo sforzo su tre serie ed è il default, **Volume controllato** usa tre serie sui multiarticolari e fino a quattro sugli isolamenti con più margine. Recuperi e RIR sono prescritti per singola serie e per classe dell'esercizio, non tramite due controlli globali indipendenti.
- Dal menu del singolo esercizio restano disponibili override avanzati per massimo serie, intervallo di ripetizioni e RIR. Servono per esigenze specifiche e non complicano la configurazione generale.
- La progressione considera tutte le serie completate. Se il RIR viene inserito soltanto alla fine, per le altre serie usa il RIR target già prescritto; non scarta i dati precedenti.
- Una seduta sotto obiettivo mantiene la prescrizione in assenza di una scelta esplicita di ricalcolo. Un carico modificato manualmente viene invece trattato come nuova calibrazione, senza aggiungere contemporaneamente un incremento di progressione.
- Il carico sale soltanto quando il 100% delle serie è completato e ogni serie ha il limite alto come obiettivo e lo raggiunge al RIR target. Il nuovo carico deve essere disponibile, entro il 10% e compatibile con il minimo del range; le reps ripartono dal minimo. Una singola serie eccezionale non nasconde le altre.
- L’e1RM usa Brzycki fino a 10 ripetizioni equivalenti ed Epley oltre 10, dove Brzycki diventa instabile.
- L’e1RM rimane una metrica di storico e calibrazione; dopo il primo carico la progressione operativa usa peso, ripetizioni e RIR realmente registrati.
- Alla prima comparsa di un esercizio a corpo libero viene chiesto il massimo di ripetizioni pulite; la prima prescrizione considera il RIR di ogni serie, un decadimento conservativo tra le serie e il limite di ripetizioni dell’esercizio.
- Per corpo libero ed elastici vengono adattate le ripetizioni, non viene inventato un carico in kg.
- RIR, ripetizioni effettive, serie completate e tipo di esercizio contribuiscono anche alla fatica stimata.

## Catalogo esercizi

Il catalogo è uno snapshot statico curato a partire dall’API inglese di [wger](https://wger.de), aggiornato manualmente durante lo sviluppo. L’app non sincronizza dati a runtime, non effettua chiamate all’API wger e non classifica esercizi dal testo: importa pattern, muscoli frazionari, attrezzatura, tipo di carico ed eleggibilità già materializzati nel JSON. Gli ID e i nomi inglesi restano stabili; l’eventuale traduzione italiana viene conservata separatamente.

Per aggiornare manualmente gli snapshot durante lo sviluppo:

```bash
npm run sync:wger
```

Il comando è solo uno strumento di sviluppo e non viene incluso nel bundle della PWA. Al termine ricostruisce automaticamente anche `docs/`; con un server di sviluppo o una PWA già aperta basta quindi ricaricare la pagina.

Gli snapshot inclusi sono:

- `src/generated/wger-exercises.json`: snapshot sorgente wger;
- `src/generated/exercise-catalog.json`: catalogo statico curato usato dal generatore;
- `src/generated/wger-exercise-details.json`: snapshot completo delle descrizioni usato solo durante lo sviluppo;
- `src/generated/exercise-details.json`: guide degli esercizi approvati incorporate nell’app;
- `public/exercise-images/`: immagini scaricate localmente durante la sync e precaricate dalla PWA per l’uso offline.

Il ranking favorisce i movimenti fondamentali. I record Wger non approvati restano negli snapshot sorgente per consultazione e sviluppo, ma non vengono più inseriti nel bundle runtime. Licenza e autore vengono conservati per ciascuna voce approvata.

## Backup locale e Nextcloud

Da **Impostazioni → Backup e cloud** si può:

- esportare un JSON versionato contenente profilo, preferenze, limiti esercizi, storico e workout in corso;
- importare un backup locale, validato prima della conferma e della sostituzione dei dati;
- caricare o ripristinare `easyfit-backup.json` direttamente da Nextcloud.

Si inserisce il normale indirizzo usato per aprire Nextcloud, per esempio `https://cloud.example.com`, insieme a username e app password. Easyfit ricava internamente l’endpoint WebDAV, crea automaticamente la cartella `Easyfit` nella root dell’account e vi salva il backup. Sono accettati anche un URL dell’app File o una vecchia configurazione contenente l’endpoint WebDAV: vengono normalizzati automaticamente all’indirizzo dell’istanza. L’app password non viene salvata: resta in memoria soltanto finché il pannello Nextcloud è aperto e non entra mai nel JSON esportato.

**Carica / sovrascrivi** usa `PUT`, mentre **Ripristina dal cloud** usa `GET` e richiede conferma prima di sostituire i dati locali. Non esistono sincronizzazione, merge o upload in background: entrambe le operazioni partono esclusivamente dai pulsanti del pannello. WebDAV richiede HTTPS, salvo server locali. Essendo una PWA statica, una Nextcloud su un dominio differente deve consentire dal browser le richieste WebDAV/CORS provenienti dal dominio dell’app; in caso contrario import ed export locali continuano a funzionare senza configurazioni server.

## Funzioni incluse

- onboarding in tre passaggi senza previsione artificiale dei giorni settimanali;
- generazione esclusivamente adattiva per stimolo frazionario, frequenza misurata, recenza, durata e attrezzatura;
- rigenerazione automatica della scheda pronta quando cambiano le impostazioni di allenamento;
- sessione iniziata persistente: può essere messa in pausa tornando alla navigazione, ripresa dalla home oppure scartata con conferma; sopravvive anche al reload della PWA;
- equilibrio per durata tra multiarticolari prioritari e accessori mirati;
- multifrequenza adattiva con massimo un esercizio lower per sessione e rotazione basata sullo storico reale;
- calibrazione del primo carico, delle ripetizioni massime a corpo libero ed e1RM progressivo;
- filtri globali per corpo libero ridondante, addominali diretti e polpacci, più registro esplicito che esclude movimenti ibridi, olimpici o ambigui da ogni generazione;
- Catalogo essenziale attivo di default; le microvarianti restano ricercabili e apribili esplicitamente nella sostituzione;
- rientro graduale automatico dopo oltre dieci giorni di pausa;
- sostituzione di un esercizio con una lista graduata: prima i movimenti equivalenti più consigliati, poi gli altri esercizi con lo stesso muscolo target e infine quelli che lo allenano come muscolo secondario significativo;
- menu esercizio con lista ricercabile di sostituzioni compatibili, rimozione dal workout o esclusione permanente ripristinabile;
- refresh con scelta esplicita fra proposte complete tutte adattive e compatibili con l’attrezzatura attuale;
- continuità automatica per pattern, senza Focus configurabili o stato duplicato;
- registrazione modificabile di serie, ripetizioni, peso e RIR;
- stato per gruppo muscolare con priorità, percentuale di stimolo coperto e indicazione esplicita dei target scelti per il prossimo workout; le famiglie di movimento usate internamente dall’engine non vengono presentate come gruppi muscolari;
- nomi inglesi canonici con traduzione italiana opzionale;
- guida inglese apribile per ogni esercizio approvato e immagine locale, con licenza distinta, quando disponibile;
- timer di recupero;
- area Progressi con riepilogo settimanale degli esercizi ricorrenti, schede Forza, Volume, Record e Attività, più storico del singolo esercizio;
- menu Impostazioni completo e reset confermato di profilo, storico, workout e preferenze locali;
- backup JSON con import/export e upload/ripristino manuale Nextcloud WebDAV;
- installazione PWA e uso offline.

Profilo, storico e workout restano in IndexedDB sul dispositivo, con archiviazione atomica delle sessioni. Al primo avvio i dati presenti in `localStorage` vengono migrati automaticamente e rimossi dalla vecchia memoria solo dopo il salvataggio riuscito. L’app richiede inoltre al browser la persistenza dell’archivio, quando supportata. Vengono inviati fuori dal dispositivo soltanto quando l’utente preme esplicitamente **Carica / sovrascrivi**.


## Dominio pubblico

Sito: https://easyfit.davidaffo.com/

GitHub Pages pubblica dal branch `master`, cartella `/docs`, con Custom domain `easyfit.davidaffo.com`. Il file `public/CNAME` conserva il dominio anche dopo una nuova build.

Su Cloudflare usare un CNAME `easyfit` verso `davidaffo.github.io`, in modalità DNS only. Abilitare Enforce HTTPS su GitHub quando il certificato è disponibile. I percorsi relativi degli asset supportano la radice del nuovo dominio.

Il nuovo sottodominio ha un archivio del browser separato. I dati del vecchio indirizzo non migrano automaticamente: esportare quelli ancora disponibili e importarli dalla nuova app, quando la funzione è disponibile. Per usare il nuovo indirizzo come PWA, installare l’app dal nuovo dominio.
