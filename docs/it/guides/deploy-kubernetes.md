---
source: guides/deploy-kubernetes.md
source_hash: c2cb251b066f
---
# Installazione su Kubernetes

Il chart Helm in `deploy/helm/plclake` esegue la piattaforma come un unico pod con hardening
davanti a un database PostgreSQL fornito da te. Questa pagina tratta il Secret, i valori che
contano e i limiti del chart.

## Requisiti

- Kubernetes e Helm 3, con una copia del repository (il chart si installa dalla cartella
  `deploy/helm/plclake`).
- PostgreSQL 18 raggiungibile dal cluster: un servizio gestito o un operatore come
  CloudNativePG. I suoi backup sono a tuo carico.
- Un ingress controller. I valori di staging e produzione sono scritti per ingress-nginx e
  cert-manager.
- Facoltativo: il Prometheus Operator, per il ServiceMonitor.

## Creare il Secret

Il pod legge ogni chiave del Secret indicato in `existingSecret` come variabile d'ambiente.

| Chiave | Obbligatoria | Contenuto |
| --- | --- | --- |
| `DATABASE_URL` | Sì | `postgres://utente:password@host:5432/database`, eventualmente con `?sslmode=require` |
| `SECRETS_ENCRYPTION_KEY` | Sì | 64 caratteri esadecimali; conservala per tutta la vita dell'installazione |
| `AUTH_ADMIN_PASSWORD` | Alla prima installazione | Almeno 12 caratteri; crea il primo amministratore su un database vuoto, e dopo si può togliere dal Secret |
| `AUTH_ADMIN_EMAIL` | No | Nome di accesso del primo amministratore, predefinito `admin@plant.local` |
| `API_READ_TOKEN` | Con il ServiceMonitor | La credenziale che Prometheus invia a `/metrics` |
| `SMTP_USER`, `SMTP_PASS`, `ALERT_WEBHOOK_SECRET` | No | Credenziali del server di posta e del webhook |
| `TRUST_PROXY_AUTH_SECRET` | Con il single sign-on | Vedi [Chiavi API e utenti](api-keys-and-users.md#single-sign-on-attraverso-un-proxy) |

```bash
kubectl create namespace plclake-prod
kubectl -n plclake-prod create secret generic plclake-prod-secrets \
  --from-literal=DATABASE_URL="postgres://plclake:<password>@<host-pg>:5432/plclake?sslmode=require" \
  --from-literal=SECRETS_ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  --from-literal=AUTH_ADMIN_EMAIL="admin@example.com" \
  --from-literal=AUTH_ADMIN_PASSWORD="<almeno 12 caratteri>" \
  --from-literal=API_READ_TOKEN="$(openssl rand -hex 32)"
```

Conserva una copia di `SECRETS_ENCRYPTION_KEY` fuori dal cluster. I Secret gestiti con
ExternalSecrets o SealedSecrets funzionano allo stesso modo, purché contengano queste chiavi.

## Installare

```bash
helm upgrade --install plclake ./deploy/helm/plclake \
  -n plclake-prod --create-namespace \
  -f ./deploy/helm/plclake/values-prod.yaml \
  --wait --timeout 4m
```

`image.tag` vale per impostazione predefinita l'`appVersion` del chart, cioè la versione a cui
il chart appartiene. Le immagini rilasciate hanno come tag la versione (`X.Y.Z`) e la versione
seguita dal commit (`X.Y.Z-<sha>`); il tag `latest` non esiste. Nella tua copia del file di
valori modifica i nomi host e il Secret TLS dell'ingress.

Controlla l'installazione:

```bash
curl -fsS https://plclake.example.com/readyz
curl -fsS https://plclake.example.com/api/v1/version
```

## Valori che contano

`values.schema.json` convalida ogni valore: una chiave sconosciuta, per esempio un errore di
battitura, fa fallire `helm install` e `helm upgrade` invece di essere ignorata.

| Valore | Predefinito | Significato |
| --- | --- | --- |
| `existingSecret` | `plclake-secrets` | Nome del Secret descritto sopra |
| `env.*` | Vedi `values.yaml` | Impostazioni non segrete, passate come variabili d'ambiente (`TRUST_PROXY`, `METRICS_AUTH_REQUIRED`, `SMTP_HOST`, `LOG_LEVEL`, ...) |
| `env.TRUST_PROXY` | `"false"`; `"1"` nei valori di staging e produzione | Imposta `"1"` dietro un ingress controller, così limiti di frequenza e registro di audit vedono gli indirizzi dei client |
| `ingress.*` | Disattivato; attivo nei valori di staging e produzione | Host, classe, Secret TLS e annotazioni |
| `persistence.enabled` | `true` | Volume per `/app/.state` (ReadWriteOnce). Con il database configurato, lo stato che conta è in PostgreSQL |
| `db.caSecret` | Vuoto | Secret con la CA di un certificato privato del database |
| `metrics.serviceMonitor.enabled` | `false`; `true` nei valori di staging e produzione | ServiceMonitor per il Prometheus Operator |
| `networkPolicy.enabled` | `false`; `true` nei valori di produzione | Limita i pod che possono raggiungere l'app |
| `probes.*` | Vedi più sotto | Probe di avvio, liveness e readiness |
| `rolloutOnSecretChange` | `true` | Riavvia i pod quando il contenuto del Secret è cambiato fra due esecuzioni di `helm upgrade` |
| `resources` | Richiesti 200m di CPU e 256 MiB, limite 1 CPU e 1 GiB | Più alti nei valori di produzione |

L'elenco completo delle variabili d'ambiente è in [Configurazione](../reference/configuration.md).

## TLS verso il database con una CA privata

Il TLS si usa quando `DATABASE_SSL=true` (impostato nei valori di staging e produzione) o quando
lo `sslmode` di `DATABASE_URL` è `require`, `verify-ca` o `verify-full`. Il certificato del
server viene sempre verificato. Con una CA privata, come quella di CloudNativePG, la verifica
con le CA di sistema fallisce con `self-signed certificate in certificate chain`. Non
disattivare la verifica; monta la CA:

```bash
helm upgrade --install plclake ./deploy/helm/plclake ... --set db.caSecret=<cluster>-ca
```

Il chart monta la chiave `ca.crt` di quel Secret (`db.caSecretKey`) in `/etc/plclake/db-ca`
(`db.caMountPath`) e imposta `DATABASE_SSL_CA_FILE`. La CA viene letta all'avvio del pod.

## Metriche e ServiceMonitor

In produzione `/metrics` richiede una credenziale (`METRICS_AUTH_REQUIRED="true"`). Il
ServiceMonitor invia come token bearer la chiave `API_READ_TOKEN` di `existingSecret`; con
`metrics.serviceMonitor.bearerTokenSecret.name` e `.key` puoi scegliere un altro Secret o
un'altra chiave.

- Il ServiceMonitor viene creato solo se il cluster espone `monitoring.coreos.com/v1`. Senza il
  Prometheus Operator l'installazione riesce e le note di rilascio stampano un avviso.
- Il chart rifiuta di generare un ServiceMonitor senza token finché `/metrics` ne richiede uno,
  perché ogni raccolta riceverebbe 401.
- Per un Prometheus Operator vecchio, senza `authorization` sugli endpoint, imposta
  `metrics.serviceMonitor.bearerTokenSecret.useLegacyField=true`.

Non impostare mai `METRICS_AUTH_REQUIRED="false"` dove l'ingress espone il servizio fuori dal
cluster. I nomi delle metriche sono elencati in [Osservabilità](../reference/observability.md).

## NetworkPolicy

`values-prod.yaml` attiva la NetworkPolicy e lascia raggiungere il pod solo ai namespace
`ingress-nginx` e `monitoring`. Adatta i nomi dei namespace al tuo cluster
(`kubectl get ns --show-labels`). Un ingress controller che gira con `hostNetwork: true` non
corrisponde a un selettore di namespace: ammetti gli indirizzi dei nodi con un `ipBlock`.
`networkPolicy.ingressFrom` non può essere vuoto quando la policy è attiva.

Il traffico in uscita non è limitato, a meno che `networkPolicy.egress.enabled=true`. In quel
caso il DNS resta sempre ammesso; aggiungi il database, il server di posta e le destinazioni
dei webhook a `networkPolicy.egress.rules`.

## Una sola replica

La piattaforma gira con una sola replica. Le finestre di feature in corso di calcolo, i
controlli sui doppioni e l'assegnazione dei gateway stanno nella memoria del processo: due
repliche che ricevono i lotti dello stesso gateway si sovrascrivono le finestre a vicenda, e
letture già confermate vanno perse. Per questo il chart rifiuta di generare i manifest quando
`replicaCount` è maggiore di 1 o l'autoscaling è attivo. Sessioni e limiti di frequenza sono
condivisi tramite PostgreSQL. Il supporto a più repliche è seguito
nell'[issue #4](https://github.com/salvo8519/plclake/issues/4).

Con la persistenza attiva il Deployment usa la strategia `Recreate`, quindi ogni aggiornamento
comporta un breve fermo: il vecchio pod rilascia il volume prima che parta il nuovo. Nel
frattempo gli edge gateway tengono le letture nello spool e le consegnano dopo.

## Probe

| Probe | Percorso | Impostazione |
| --- | --- | --- |
| Avvio | `/healthz` | Fino a 120 secondi (24 x 5 s): il server si mette in ascolto solo dopo essersi collegato al database, cosa che ritenta per circa un minuto (`DATABASE_CONNECT_RETRIES`, predefinito 10) |
| Liveness | `/healthz` | Ogni 15 s, non dipende dal database |
| Readiness | `/readyz` | Ogni 10 s; 503 finché il database non risponde o mentre il pod si ferma |

Alza `probes.startup.failureThreshold` se alzi `DATABASE_CONNECT_RETRIES`.

## Dimensione delle richieste all'ingress

L'app accetta corpi JSON fino a 4 MB; i valori di staging e produzione impostano
`nginx.ingress.kubernetes.io/proxy-body-size: "4m"` (il valore predefinito di ingress-nginx è
1 MB). Mantieni lo stesso limite con un altro ingress controller, altrimenti i lotti di
acquisizione più grandi ricevono 413 dall'ingress.

## Aggiornare, tornare indietro, ruotare i segreti

- Aggiorna con lo stesso comando `helm upgrade --install` e il nuovo chart. L'app migra lo
  schema del database all'avvio: fai prima un backup del database.
- `helm rollback plclake -n plclake-prod` torna alla release precedente. Dopo un cambio di
  schema, tornare indietro richiede anche il backup del database fatto prima dell'aggiornamento.
- Dopo aver cambiato il Secret fuori da Helm, riavvia il pod:
  `kubectl -n plclake-prod rollout restart deployment/plclake` (il deployment prende il nome
  della release, `<release>-plclake` quando il nome della release non contiene `plclake`).
- Valori scritti per il chart 1.1.0: le chiavi `serviceMonitor.*` al primo livello ora sono
  `metrics.serviceMonitor.*`, e lo schema rifiuta la vecchia chiave.
