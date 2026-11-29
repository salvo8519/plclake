<!-- i18n source: DISCLAIMER.md source_hash: 3e32ede063fd -->
# Avvertenze

Queste avvertenze integrano la
[licenza Apache 2.0](https://github.com/salvo8519/plclake/blob/main/LICENSE) con cui PLCLake è
distribuito. Non la sostituiscono: dove i due testi divergono, prevale la licenza.

## Finalità

PLCLake è un connettore per la raccolta dei dati. Legge i dati dei PLC e dei contatori
industriali, li cataloga e li rende disponibili a dashboard, report e dataset.

## Che cosa PLCLake non è

- Non è un sistema di controllo: non comanda le macchine e non deve essere usato per farlo.
- Non è un sistema di sicurezza: nessuna funzione di sicurezza può dipendere da PLCLake, dai
  suoi alert o dalla tempestività dei suoi dati.
- Non è certificato secondo la IEC 62443 né secondo altre norme di sicurezza industriale.
- Non è un contatore fiscale o di fatturazione: le quantità di energia e di gas che calcola
  sono stime ricavate da letture aggregate.

## Completezza dei dati

Alcune letture possono mancare dai dati che PLCLake rende disponibili: le letture che non
superano la validazione vanno in quarantena, quelle che arrivano dopo che la loro finestra
temporale è stata scritta vengono contate ma non aggregate, e quelle in attesa nel buffer
dell'edge gateway vengono eliminate, a partire dalle più vecchie, quando il buffer è pieno.
Prima di trarre conclusioni dai dati, controllare i contatori e la quarantena.

## Responsabilità di chi lo gestisce

L'organizzazione che installa e gestisce PLCLake resta responsabile del proprio impianto, delle
proprie reti e dei propri dati: della progettazione e segmentazione della rete, della
configurazione e delle credenziali, della verifica dei dati prima di farvi affidamento e del
rispetto delle norme, dei regolamenti e delle leggi applicabili alla propria attività.
