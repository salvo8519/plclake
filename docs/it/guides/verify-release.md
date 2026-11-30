---
source: guides/verify-release.md
source_hash: 76e46c0b792c
---
# Verificare un'immagine di rilascio

Ogni immagine PLCLake pubblicata dalla versione 1.2.0 in poi porta tre prove: una firma, la
provenienza della build e una distinta dei componenti software (SBOM). Permettono a chi installa
PLCLake di controllare, prima di avviarla, che l'immagine sia stata costruita dal workflow di
rilascio di questo repository e che cosa contiene. I controlli richiedono l'accesso a GitHub
Container Registry e al registro pubblico di Sigstore; su una rete di impianto senza Internet, si
eseguono sulla macchina che scarica le immagini.

| Prova | Che cosa dimostra | Formato |
| --- | --- | --- |
| Firma | Il digest dell'immagine è stato firmato dal workflow di rilascio di `salvo8519/plclake` | Firma Sigstore senza chiave, registrata nel registro pubblico di trasparenza |
| Provenienza | Quale workflow, commit e input di build hanno prodotto l'immagine | Attestazione di provenienza SLSA |
| SBOM | Quali pacchetti del sistema operativo e librerie contiene l'immagine | Attestazione SPDX |

## Controllare la firma

Installate [cosign](https://docs.sigstore.dev/cosign/system_config/installation/), poi:

```bash
cosign verify ghcr.io/salvo8519/plclake:1.2.0 \
  --certificate-identity 'https://github.com/salvo8519/plclake/.github/workflows/release.yml@refs/tags/v1.2.0' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

Il comando riesce solo per un'immagine firmata da `release.yml` eseguito sul tag `v1.2.0`; per un'altra versione cambiate sia il tag dell'immagine sia l'identità. Stampa il digest verificato (`sha256:...`): usate quel digest nei comandi che seguono, così leggete esattamente l'immagine verificata.
Anche le immagini di staging costruite da `main` sono firmate, con l'identità che termina in
`@refs/heads/main`: non accettate quell'identità per un'installazione di produzione. Un'immagine
non firmata o alterata fallisce con `no matching signatures`: non avviatela.

## Leggere SBOM e provenienza

```bash
docker buildx imagetools inspect ghcr.io/salvo8519/plclake@sha256:<digest> --format '{{ json .SBOM }}'
docker buildx imagetools inspect ghcr.io/salvo8519/plclake@sha256:<digest> --format '{{ json .Provenance }}'
```

La SBOM si può importare in uno scanner di vulnerabilità o in un inventario degli asset; la
provenienza indica il commit, così l'immagine si collega al sorgente e al
[changelog](https://salvo8519.github.io/plclake/project/changelog/).

## Fissare il digest

Un tag si può spostare, un digest no. Dopo la verifica scrivete il digest nell'installazione
(`PLCLAKE_IMAGE=ghcr.io/salvo8519/plclake:1.2.0@sha256:...` on-premise,
`--set image.tag="1.2.0@sha256:..."` con Helm), così l'impianto esegue esattamente l'immagine
controllata. Il digest è stampato da `cosign verify` e da
`docker buildx imagetools inspect ghcr.io/salvo8519/plclake:1.2.0`.

Le immagini pubblicate prima della 1.2.0 non hanno firma né attestazioni.
