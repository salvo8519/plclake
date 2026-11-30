# Verify a release image

Every PLCLake image published from version 1.2.0 on carries three pieces of evidence: a signature,
a build provenance and a software bill of materials (SBOM). They let whoever installs PLCLake
check, before running it, that the image was built by this repository's release workflow and what
it contains. The checks need network access to GitHub Container Registry and to the public
Sigstore log; on an offline plant network, run them on the machine that downloads the images.

| Evidence | What it proves | Format |
| --- | --- | --- |
| Signature | The image digest was signed by the release workflow of `salvo8519/plclake` | Sigstore keyless signature, recorded in the public transparency log |
| Provenance | Which workflow, commit and build inputs produced the image | SLSA provenance attestation |
| SBOM | Which operating system packages and libraries the image contains | SPDX attestation |

## Check the signature

Install [cosign](https://docs.sigstore.dev/cosign/system_config/installation/), then:

```bash
cosign verify ghcr.io/salvo8519/plclake:1.2.0 \
  --certificate-identity 'https://github.com/salvo8519/plclake/.github/workflows/release.yml@refs/tags/v1.2.0' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

The command succeeds only for an image signed by `release.yml` running on the tag `v1.2.0`; for another version, change both the image tag and the identity. It prints the verified digest (`sha256:...`): use that digest in the commands below, so that what you read is exactly the image you verified. Staging
images built from `main` are signed too, with the identity ending in `@refs/heads/main`; do not
accept that identity for a production installation. An unsigned or altered image fails with
`no matching signatures`: do not run it.

## Read the SBOM and the provenance

```bash
docker buildx imagetools inspect ghcr.io/salvo8519/plclake@sha256:<digest> --format '{{ json .SBOM }}'
docker buildx imagetools inspect ghcr.io/salvo8519/plclake@sha256:<digest> --format '{{ json .Provenance }}'
```

The SBOM can be imported into a vulnerability scanner or an asset inventory; the provenance names
the commit, so the image can be matched to the source and to the
[changelog](https://salvo8519.github.io/plclake/project/changelog/).

## Pin the digest

A tag can be moved; a digest cannot. After verifying, write the digest in the deployment
(`PLCLAKE_IMAGE=ghcr.io/salvo8519/plclake:1.2.0@sha256:...` on premise,
`--set image.tag="1.2.0@sha256:..."` with Helm), so that the plant runs exactly the image that
was checked. The digest is printed by `cosign verify` and by
`docker buildx imagetools inspect ghcr.io/salvo8519/plclake:1.2.0`.

Images published before 1.2.0 carry no signature or attestations.
