// Dashboard bug reports (/support, 2.1.0): optional notifications when a new
// report is submitted. Three channels, all best-effort — a failure in any of
// them is logged and never fails the user's submission:
//
//   1. The report is always saved to the support_reports table + /staff/support.
//   2. Discord webhook (optional): if dashboard.supportWebhookUrl is set in
//      config.json, the report is POSTed there as an embed. No URL is
//      configured yet — the support server doesn't exist. To enable it, make
//      the support server, then Server Settings → Integrations → Webhooks →
//      New Webhook → Copy Webhook URL, and paste it into config.json as
//      dashboard.supportWebhookUrl. Empty/missing = no webhook, nothing breaks.
//   3. Staff DMs: every dashboard staff member with a resolvable Discord user
//      ID gets one DM per report. Staff = config.ownerId + config.staffUserIds
//      + the staff_users table. Local dashboard accounts (username/password,
//      dashboard_accounts) carry no Discord user ID, so they can't be DM'd
//      and are skipped. The reporter is not DM'd about their own report.
//      DMs use the same create-DM-channel-then-post pattern as modmail
//      (src/dashboard.js): POST /users/@me/channels, then POST the message.
//      Closed DMs / no shared server just log and move on.
const axios = require('axios');
const config = require('./config');
const staffUtils = require('./staff');

const EMBED_COLOR = 0xed4245; // red — a bug report, not a normal announcement

function truncate(str, n) {
  const s = String(str || '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

// Absolute link to the staff support page when the dashboard has a public
// URL configured, otherwise the dashboard-relative path (DMs can't use a
// relative link, so staff just get the path as text in that case).
function supportPageUrl() {
  const base = (config.dashboard?.publicUrl || '').replace(/\/$/, '');
  return base ? `${base}/staff/support` : '/staff/support';
}

function isDiscordWebhookUrl(url) {
  return typeof url === 'string' && /^(https:\/\/)(canary\.|ptb\.)?discord(app)?\.com\/api\/webhooks\//.test(url.trim());
}

function reporterLabel(report) {
  if (report.reporter_name) return report.reporter_id ? `${report.reporter_name} (${report.reporter_id})` : report.reporter_name;
  return report.reporter_id ? String(report.reporter_id) : 'Anonymous';
}

// Full embed for the webhook: reporter, where, what went wrong, steps.
function buildWebhookPayload(report) {
  const fields = [
    { name: 'Reporter', value: truncate(reporterLabel(report), 1024), inline: true },
    { name: 'Where', value: truncate(report.page || 'Not specified', 1024), inline: true },
    { name: 'What went wrong', value: truncate(report.body || report.title || '—', 1024) },
  ];
  if (report.steps) fields.push({ name: 'Steps to reproduce', value: truncate(report.steps, 1024) });
  if (report.reporter_contact) fields.push({ name: 'Contact', value: truncate(report.reporter_contact, 1024), inline: true });
  return {
    embeds: [{
      title: truncate(`🐛 New bug report${report.id ? ` #${report.id}` : ''}: ${report.title || 'Untitled'}`, 256),
      color: EMBED_COLOR,
      fields,
      footer: { text: 'Oracle Raven dashboard · Staff: /staff/support' },
      timestamp: new Date().toISOString(),
    }],
  };
}

// Short embed for staff DMs: reporter, one-line summary, link to triage it.
function buildDmEmbed(report) {
  return {
    title: `🐛 New bug report${report.id ? ` #${report.id}` : ''}`,
    description: truncate(report.title || 'Untitled', 4096),
    color: EMBED_COLOR,
    fields: [
      { name: 'Reporter', value: truncate(reporterLabel(report), 1024), inline: true },
      { name: 'Where', value: truncate(report.page || 'Not specified', 1024), inline: true },
    ],
    footer: { text: `View it: ${supportPageUrl()}` },
    timestamp: new Date().toISOString(),
  };
}

async function sendWebhook(report) {
  const url = (config.dashboard?.supportWebhookUrl || '').trim();
  if (!url) return { sent: false, reason: 'no webhook configured' };
  if (!isDiscordWebhookUrl(url)) {
    console.warn('[support] dashboard.supportWebhookUrl is not a Discord webhook URL — skipping webhook post.');
    return { sent: false, reason: 'not a Discord webhook URL' };
  }
  try {
    await axios.post(url, buildWebhookPayload(report), { timeout: 10_000 });
    return { sent: true };
  } catch (err) {
    console.warn('[support] webhook post failed (report still saved):', err?.response?.data?.message || err.message);
    return { sent: false, reason: err.message };
  }
}

async function sendStaffDms(report) {
  const ids = new Set();
  if (config.ownerId) ids.add(String(config.ownerId));
  (config.staffUserIds || []).forEach((id) => ids.add(String(id)));
  try {
    for (const s of await staffUtils.listStaff()) ids.add(String(s.user_id));
  } catch (err) {
    console.warn('[support] could not list staff_users for DMs:', err.message);
  }
  if (report.reporter_id) ids.delete(String(report.reporter_id)); // don't DM the reporter about their own report
  // Local dashboard accounts (dashboard_accounts) have no linked Discord
  // user ID, so there is nothing to DM for them — skipped by construction.
  const botHeaders = { Authorization: `Bot ${config.token}` };
  let sent = 0;
  for (const userId of ids) {
    try {
      const dm = await axios.post('https://discord.com/api/v10/users/@me/channels',
        { recipient_id: userId }, { headers: botHeaders, timeout: 10_000 });
      if (dm?.data?.id) {
        await axios.post(`https://discord.com/api/v10/channels/${dm.data.id}/messages`,
          { embeds: [buildDmEmbed(report)] }, { headers: botHeaders, timeout: 10_000 });
        sent += 1;
      }
    } catch (err) {
      // DMs closed, no shared server, user deleted — log and move on.
      console.warn(`[support] DM to staff ${userId} failed (report still saved):`, err?.response?.data?.message || err.message);
    }
  }
  return { sent, total: ids.size };
}

// Fire all notifications for a new report. Never throws — every failure is
// logged inside the senders, so a broken webhook or closed DMs can't fail
// the user's submission.
async function notifySupportReport(report) {
  const webhook = await sendWebhook(report);
  const dms = await sendStaffDms(report);
  return { webhook, dms };
}

module.exports = {
  truncate,
  supportPageUrl,
  isDiscordWebhookUrl,
  reporterLabel,
  buildWebhookPayload,
  buildDmEmbed,
  notifySupportReport,
};
