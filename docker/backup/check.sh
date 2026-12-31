#!/bin/sh
# فحص حالة النسخ (كل ساعة): عمر آخر نسخة كاملة، أرشفة WAL شغالة، أخطاء الأرشفة، آخر فشل في أي عملية نسخ، والنسخة الخارجية — والنتيجة في status.json.
# أي مشكلة = سطر «BACKUP ALERT» في لوج الحاوية، والسيرفر بيقرا status/status.json (للقراية بس) ويبعت إشعار داخلي للأدمن (D-0005).
. /opt/backup/lib.sh
problems=""
last=$(ls "$BACKUP_ROOT/base" | grep '\.tar\.gz$' | sort | tail -1 || true)
if [ -z "$last" ]; then problems="$problems no-full-backup;"; else
  age=$(( ( $(date -u +%s) - $(stat -c %Y "$BACKUP_ROOT/base/$last") ) / 3600 ))
  [ "$age" -le 26 ] || problems="$problems full-backup-age=${age}h;"
fi
arch=$(psql -XAtc "SELECT failed_count, coalesce(extract(epoch from now()-last_archived_time)::int, -1), coalesce(extract(epoch from now()-last_failed_time)::int, -1) FROM pg_stat_archiver" 2>/dev/null || echo "x|x|x")
fails=$(echo "$arch" | cut -d'|' -f1); since_ok=$(echo "$arch" | cut -d'|' -f2); since_fail=$(echo "$arch" | cut -d'|' -f3)
if [ "$fails" = "x" ]; then problems="$problems db-unreachable;"
elif [ "$since_fail" -ge 0 ] && { [ "$since_ok" -lt 0 ] || [ "$since_fail" -lt "$since_ok" ]; }; then problems="$problems wal-archive-failing;"; fi
# آخر حالة لكل نوع عملية (base/dump/offsite/offsite-wal) في آخر 26 ساعة: لو آخرها فشل = مشكلة (ولو نجحت بعدها خلاص)
if [ -f "$LOG" ]; then
  cutoff=$(date -u -d "@$(( $(date -u +%s) - 93600 ))" +%Y-%m-%dT%H:%M:%SZ)
  failed=$(sed -n 's/^{"at":"\([^"]*\)","kind":"\([^"]*\)","status":"\([^"]*\)".*/\1 \2 \3/p' "$LOG" \
    | awk -v cut="$cutoff" '$1 >= cut && $2 != "check" { s[$2] = $3 } END { for (k in s) if (s[k] != "ok") printf "%s-failed;", k }')
  [ -z "$failed" ] || problems="$problems $failed"
fi
# النسخة الخارجية (B-66): المجلد متركّب، وفيه نسخة كاملة مشفّرة عمرها أقل من 26 ساعة
if [ ! -d "$OFFSITE_DIR" ] || [ ! -w "$OFFSITE_DIR" ]; then problems="$problems offsite-unavailable;"
elif [ -n "$last" ]; then
  olast=$(ls "$OFFSITE_DIR/base" 2>/dev/null | grep '\.tar\.gz\.enc$' | sort | tail -1 || true)
  if [ -z "$olast" ]; then problems="$problems no-offsite-backup;"; else
    oage=$(( ( $(date -u +%s) - $(stat -c %Y "$OFFSITE_DIR/base/$olast") ) / 3600 ))
    [ "$oage" -le 26 ] || problems="$problems offsite-backup-age=${oage}h;"
  fi
fi
status=ok; [ -n "$problems" ] && status=alert
# آخر اختبار استعادة ناجح (restore-test.sh): بيظهر في «حالة النظام»
rtest=""; [ ! -f "$LOG" ] || rtest=$(sed -n 's/^{"at":"\([^"]*\)","kind":"restore-test","status":"ok".*/\1/p' "$LOG" | tail -1)
json=$(printf '{"at":"%s","status":"%s","lastFull":"%s","lastRestoreTest":"%s","walSecondsSinceArchived":"%s","problems":"%s"}' "$(now_utc)" "$status" "$last" "$rtest" "$since_ok" "$problems")
echo "$json" > "$BACKUP_ROOT/status.json"
# نسخة في مجلد لوحده بيتركّب في السيرفر للقراية بس (من غير ما السيرفر يشوف النسخ نفسها) — كتابة ذرّية
mkdir -p "$BACKUP_ROOT/status" && chmod 755 "$BACKUP_ROOT/status"
echo "$json" > "$BACKUP_ROOT/status/status.json.tmp" && chmod 644 "$BACKUP_ROOT/status/status.json.tmp" && mv "$BACKUP_ROOT/status/status.json.tmp" "$BACKUP_ROOT/status/status.json"
[ "$status" = ok ] || { log_event check alert "" "$problems"; exit 1; }
