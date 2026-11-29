{{- define "tail.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "tail.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else if contains (include "tail.name" .) .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name (include "tail.name" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "tail.labels" -}}
{{ include "tail.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{- end -}}

{{- define "tail.selectorLabels" -}}
app.kubernetes.io/name: {{ include "tail.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "tail.image" -}}
{{- printf "%s:%s" .Values.image.repository (default .Chart.AppVersion .Values.image.tag) -}}
{{- end -}}

{{- define "tail.generatedSecret" -}}
{{- printf "%s-generated" (include "tail.fullname" .) -}}
{{- end -}}

{{- define "tail.postgresqlHost" -}}
{{- printf "%s-postgresql" (include "tail.fullname" .) -}}
{{- end -}}

{{- define "tail.origin" -}}
{{- $origin := required "origin is required: set it to the URL people open Tail at, like https://tail.example.com" .Values.origin -}}
{{- if not (regexMatch "^https?://[^/]+$" $origin) -}}
{{- fail (printf "origin must be a URL with no path or trailing slash, like https://tail.example.com (got %q)" $origin) -}}
{{- end -}}
{{- $origin -}}
{{- end -}}

{{- define "tail.validate" -}}
{{- if ne (empty .Values.mail.from) (empty .Values.mail.existingSecret) -}}
{{- fail "mail.from and mail.existingSecret go together. Set both to send email, or neither to turn it off." -}}
{{- end -}}
{{- if and .Values.postgresql.enabled .Values.database.existingSecret -}}
{{- fail "postgresql.enabled and database.existingSecret are both set. Turn postgresql.enabled off to use your own database, or clear database.existingSecret to use the bundled one." -}}
{{- end -}}
{{- $storage := .Values.storage -}}
{{- if and (include "tail.storageSingleNode" .) (gt (int (include "tail.webMaxReplicas" .)) 1) -}}
{{- fail (printf "web can run %s replicas, but the filesystem storage volume is %s, which only one node can mount. Set storage.filesystem.accessMode to ReadWriteMany on a storage class that supports it, use storage.driver=s3, or run one web replica with autoscaling off." (include "tail.webMaxReplicas" .) $storage.filesystem.accessMode) -}}
{{- end -}}
{{- with .Values.web.autoscaling -}}
{{- if and .enabled (gt (int .minReplicas) (int .maxReplicas)) -}}
{{- fail (printf "web.autoscaling.minReplicas (%d) is above maxReplicas (%d)." (int .minReplicas) (int .maxReplicas)) -}}
{{- end -}}
{{- end -}}
{{- if and (eq $storage.driver "s3") (not $storage.s3.bucket) -}}
{{- fail "storage.driver is s3, so storage.s3.bucket must name the bucket attachments go in." -}}
{{- end -}}
{{- if not (or .Values.postgresql.enabled .Values.database.existingSecret) -}}
{{- fail "No database: set database.existingSecret to a Secret holding a postgres:// URL, or turn postgresql.enabled on." -}}
{{- end -}}
{{- end -}}

{{/* Environment shared by web, worker, and migrations. */}}
{{- define "tail.env" -}}
{{- include "tail.validate" . -}}
- name: ORIGIN
  value: {{ include "tail.origin" . | quote }}
- name: TAIL_SECRET_KEY
  valueFrom:
    secretKeyRef:
      name: {{ default (include "tail.generatedSecret" .) .Values.secretKey.existingSecret }}
      key: {{ ternary .Values.secretKey.key "secret-key" (ne .Values.secretKey.existingSecret "") }}
{{- if .Values.postgresql.enabled }}
- name: TAIL_DATABASE_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "tail.generatedSecret" . }}
      key: postgres-password
- name: DATABASE_URL
  value: {{ printf "postgres://tail:$(TAIL_DATABASE_PASSWORD)@%s:5432/tail" (include "tail.postgresqlHost" .) | quote }}
{{- else }}
- name: DATABASE_URL
  valueFrom:
    secretKeyRef:
      name: {{ .Values.database.existingSecret }}
      key: {{ .Values.database.urlKey }}
{{- if .Values.database.listenUrlKey }}
- name: DATABASE_LISTEN_URL
  valueFrom:
    secretKeyRef:
      name: {{ .Values.database.existingSecret }}
      key: {{ .Values.database.listenUrlKey }}
{{- end }}
{{- end }}
- name: STORAGE_DRIVER
  value: {{ .Values.storage.driver | quote }}
- name: ATTACHMENT_MAX_BYTES
  value: {{ .Values.storage.maxBytes | int | quote }}
{{- if eq .Values.storage.driver "filesystem" }}
- name: STORAGE_PATH
  value: /data/attachments
{{- else }}
{{- with .Values.storage.s3 }}
{{- with .endpoint }}
- name: S3_ENDPOINT
  value: {{ . | quote }}
{{- end }}
- name: S3_REGION
  value: {{ .region | quote }}
- name: S3_BUCKET
  value: {{ .bucket | quote }}
- name: S3_FORCE_PATH_STYLE
  value: {{ .forcePathStyle | quote }}
{{- with .existingSecret }}
- name: S3_ACCESS_KEY_ID
  valueFrom:
    secretKeyRef:
      name: {{ . }}
      key: S3_ACCESS_KEY_ID
- name: S3_SECRET_ACCESS_KEY
  valueFrom:
    secretKeyRef:
      name: {{ . }}
      key: S3_SECRET_ACCESS_KEY
{{- end }}
{{- end }}
{{- end }}
{{- if .Values.mail.existingSecret }}
- name: SMTP_URL
  valueFrom:
    secretKeyRef:
      name: {{ .Values.mail.existingSecret }}
      key: {{ .Values.mail.urlKey }}
- name: MAIL_FROM
  value: {{ .Values.mail.from | quote }}
{{- end }}
{{- with .Values.trustedProxyHeader }}
- name: TAIL_TRUSTED_PROXY_HEADER
  value: {{ . | quote }}
{{- end }}
{{- with .Values.extraEnv }}
{{ toYaml . }}
{{- end }}
{{- end -}}

{{- define "tail.envFrom" -}}
{{- with .Values.extraEnvFrom }}
envFrom:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}

{{- define "tail.podSpecCommon" -}}
automountServiceAccountToken: false
{{- with .Values.imagePullSecrets }}
imagePullSecrets:
  {{- toYaml . | nindent 2 }}
{{- end }}
securityContext:
  {{- toYaml .Values.podSecurityContext | nindent 2 }}
{{- with .Values.nodeSelector }}
nodeSelector:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.tolerations }}
tolerations:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.affinity }}
affinity:
  {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}

{{/* True when attachments sit on a volume only one node can mount at a time. */}}
{{- define "tail.storageSingleNode" -}}
{{- if and (eq .Values.storage.driver "filesystem") (ne .Values.storage.filesystem.accessMode "ReadWriteMany") -}}true{{- end -}}
{{- end -}}

{{- define "tail.storageClaim" -}}
{{- default (printf "%s-attachments" (include "tail.fullname" .)) .Values.storage.filesystem.existingClaim -}}
{{- end -}}

{{- define "tail.storageMount" -}}
{{- if eq .Values.storage.driver "filesystem" }}
- name: attachments
  mountPath: /data/attachments
{{- end }}
{{- end -}}

{{- define "tail.storageVolume" -}}
{{- if eq .Values.storage.driver "filesystem" }}
- name: attachments
  persistentVolumeClaim:
    claimName: {{ include "tail.storageClaim" . }}
{{- end }}
{{- end -}}

{{/* The most web replicas this release can run: the autoscaler's ceiling, or web.replicas. */}}
{{- define "tail.webMaxReplicas" -}}
{{- if .Values.web.autoscaling.enabled -}}{{ .Values.web.autoscaling.maxReplicas | int }}{{- else -}}{{ .Values.web.replicas | int }}{{- end -}}
{{- end -}}

{{/* The fewest web replicas this release runs. */}}
{{- define "tail.webMinReplicas" -}}
{{- if .Values.web.autoscaling.enabled -}}{{ .Values.web.autoscaling.minReplicas | int }}{{- else -}}{{ .Values.web.replicas | int }}{{- end -}}
{{- end -}}

{{/*
A volume only one node mounts must be released before a new pod can use it. Otherwise
roll one pod at a time onto new ones that are ready first.
*/}}
{{- define "tail.strategy" -}}
strategy:
{{- if include "tail.storageSingleNode" . }}
  type: Recreate
{{- else }}
  type: RollingUpdate
  rollingUpdate:
    maxSurge: 25%
    maxUnavailable: 0
{{- end }}
{{- end -}}

{{/* Call with (dict "root" $ "component" "web"). */}}
{{- define "tail.topologySpread" -}}
{{- if .root.Values.topologySpread.enabled -}}
topologySpreadConstraints:
{{- range list "kubernetes.io/hostname" "topology.kubernetes.io/zone" }}
  - maxSkew: 1
    topologyKey: {{ . }}
    whenUnsatisfiable: ScheduleAnyway
    labelSelector:
      matchLabels:
        {{- include "tail.selectorLabels" $.root | nindent 8 }}
        app.kubernetes.io/component: {{ $.component }}
{{- end }}
{{- end }}
{{- end -}}
