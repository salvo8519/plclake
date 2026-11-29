{{- define "plclake.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "plclake.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "plclake.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{ include "plclake.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "plclake.selectorLabels" -}}
app.kubernetes.io/name: {{ include "plclake.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "plclake.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "plclake.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Name of the Secret holding the Prometheus scrape token (defaults to existingSecret).
*/}}
{{- define "plclake.metricsTokenSecretName" -}}
{{- default .Values.existingSecret .Values.metrics.serviceMonitor.bearerTokenSecret.name }}
{{- end }}

{{/*
Fail fast on value combinations that render valid YAML but cannot work at runtime.
Included once, from deployment.yaml.
*/}}
{{- define "plclake.validateValues" -}}
{{- $p := .Values.persistence }}
{{- if and $p.enabled (has $p.accessMode (list "ReadWriteOnce" "ReadWriteOncePod")) (or .Values.autoscaling.enabled (gt (int .Values.replicaCount) 1)) }}
{{- fail (printf "plclake: replicaCount=%v / autoscaling.enabled=%v with persistence.enabled=true on a %s volume: a second pod cannot mount the state volume and sessions/rate limits are per-process. Keep a single replica, or set persistence.enabled=false (state in PostgreSQL, key in the Secret) with sticky sessions on the ingress." .Values.replicaCount .Values.autoscaling.enabled $p.accessMode) }}
{{- end }}
{{- $sm := .Values.metrics.serviceMonitor }}
{{- if and $sm.enabled (ne (index .Values.env "METRICS_AUTH_REQUIRED" | default "" | toString | trim | lower) "false") }}
{{- if not $sm.bearerTokenSecret.enabled }}
{{- fail "plclake: metrics.serviceMonitor.enabled=true while /metrics requires authentication: enable metrics.serviceMonitor.bearerTokenSecret (every scrape would get 401)." }}
{{- end }}
{{- if not (include "plclake.metricsTokenSecretName" .) }}
{{- fail "plclake: metrics.serviceMonitor.bearerTokenSecret.name is empty and existingSecret is not set: Prometheus has no token for /metrics." }}
{{- end }}
{{- end }}
{{- if and .Values.networkPolicy.enabled (not .Values.networkPolicy.ingressFrom) }}
{{- fail "plclake: networkPolicy.enabled=true needs at least one networkPolicy.ingressFrom peer (an empty list would allow every source)." }}
{{- end }}
{{- end }}
