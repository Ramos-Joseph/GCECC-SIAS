function getDateGuardToday() {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now;
}

function parseAppointmentEnd(dateStr, timeRange) {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  const match = String(timeRange || '').match(/-\s*(\d{1,2}):(\d{2})\s*(am|pm)/i);
  if (!match) return d;

  let h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  const ap = String(match[3]).toLowerCase();
  if (h === 12) h = 0;
  if (ap === 'pm') h += 12;
  d.setHours(h, m, 0, 0);
  return d;
}

function canSetCompleted(dateStr, timeRange) {
  const endAt = parseAppointmentEnd(dateStr, timeRange);
  if (!endAt) return false;

  // Use the current real-time to allow same-day completion
  const now = new Date();
  return endAt <= now;
}

module.exports = { getDateGuardToday, canSetCompleted };
