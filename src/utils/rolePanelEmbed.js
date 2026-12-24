// Role panel embeds (3.2.5) — the shared look for role-menu and
// reaction-role panels, styled like the Vikings Hall Longhouse
// "Choose Your Path" embed: emoji title, flavor description, brand-purple
// accent border, the roles as a vertical list in embed fields (one
// per line, emoji per role), server/bot logo thumbnail, and a footer
// with icon. Before this, a role menu's embed was written once at
// create time ("No roles yet — add some with /role menu add") and
// add/remove only refreshed the dropdown, so a live menu with five
// options still read "No roles yet" above short dropdown labels like
// "Announce" / "Bot" / "Give". Both panels now rebuild this embed
// from the stored options on every add/remove.
const { EmbedBuilder } = require('discord.js');
const config = require('./config');

const LIST_HEADING = '**Available roles**';
const MAX_DESCRIPTION = 4096;

// Oracle Raven logo (dashboard/public/img/oracle-raven-logo.png),
// hosted on the dashboard — thumbnail and footer icon on every panel.
// A self-hosted dashboard.publicUrl wins; otherwise the public
// dashboard copy. Callers may pass the bot avatar as a fallback.
const HOSTED_LOGO_URL = 'https://dashboard.blairsvillenetworksolutions.xyz/img/oracle-raven-logo.png';
function logoThumbnailUrl() {
  const base = String(config.dashboard?.publicUrl || '').replace(/\/$/, '');
  return /^https:\/\//.test(base) ? `${base}/img/oracle-raven-logo.png` : HOSTED_LOGO_URL;
}

function panelTitle(title) {
  const t = String(title || 'Roles').trim() || 'Roles';
  return (/^[\p{Extended_Pictographic}🎭]/u.test(t) ? t : `🎭 ${t}`).slice(0, 256);
}

// One role line: emoji, the role mention (full name, role color), then
// the option description / requirements when present. Falls back to a
// bold label when there is no role id to mention.
function roleLine({ emoji, roleId, label, description, requirements }) {
  const icon = String(emoji || '').trim() || '🔹';
  const name = roleId ? `<@&${roleId}>` : `**${String(label || 'Role').slice(0, 100)}**`;
  const parts = [`${icon} ${name}`];
  const desc = String(description || '').trim();
  // Skip a description that just repeats the label.
  if (desc && desc.toLowerCase() !== String(label || '').trim().toLowerCase()) parts.push(desc.slice(0, 100));
  if (requirements) parts.push(`🔒 ${requirements}`);
  return parts.join(' — ');
}

function requirementText(item) {
  const reqs = [
    item.required_role_id ? `needs <@&${item.required_role_id}>` : null,
    item.min_days_in_server != null ? `${item.min_days_in_server}+ days in server` : null,
    item.min_level != null ? `level ${item.min_level}+` : null,
  ].filter(Boolean);
  return reqs.join(', ') || null;
}

// Oracle Raven brand primary (dashboard style.css --primary).
const PANEL_COLOR = 0xa36ad8;
const MAX_FIELD_VALUE = 1024; // Discord embed field limit.
const MAX_LIST_CHARS = 4500; // Stay inside the 6000-char embed total.

// The roles as a vertical list in embed fields, one role per line,
// chunked across fields when the list outgrows one field value.
function roleListFields(lines, emptyText) {
  if (!lines.length) return [{ name: '🎭 Available Roles', value: `*${emptyText}*` }];
  const fields = [];
  let value = '';
  let used = 0;
  let dropped = 0;
  for (const line of lines) {
    if (used + line.length + 1 > MAX_LIST_CHARS) { dropped += 1; continue; }
    if (value && value.length + line.length + 1 > MAX_FIELD_VALUE) {
      fields.push({ name: fields.length ? '🎭 Available Roles (continued)' : '🎭 Available Roles', value });
      value = '';
    }
    value = value ? `${value}\n${line}` : line;
    used += line.length + 1;
  }
  if (dropped > 0) value = `${value}\n*…and ${dropped} more in the menu below.*`;
  if (value) fields.push({ name: fields.length ? '🎭 Available Roles (continued)' : '🎭 Available Roles', value });
  return fields.slice(0, 25);
}

function basePanelEmbed({ title, description, fields, footer, thumbnailUrl, footerIconUrl, fallbackIconUrl, color }) {
  const embed = new EmbedBuilder()
    .setColor(color || PANEL_COLOR)
    .setTitle(panelTitle(title))
    .setDescription(String(description || '').slice(0, MAX_DESCRIPTION))
    .addFields(fields)
    .setFooter({ text: footer, iconURL: footerIconUrl || logoThumbnailUrl() || fallbackIconUrl || undefined });
  const thumb = thumbnailUrl || logoThumbnailUrl() || fallbackIconUrl;
  if (thumb) embed.setThumbnail(thumb);
  return embed;
}

// Role menu (select dropdown) panel. `menu` is the role_menus row
// ({ title, description }); `items` are role_menu_items rows.
function buildRoleMenuEmbed(menu, items, opts = {}) {
  const lines = (items || []).map((i) => roleLine({
    emoji: i.emoji,
    roleId: i.role_id,
    label: i.label,
    description: i.description,
    requirements: requirementText(i),
  }));
  return basePanelEmbed({
    title: menu?.title || 'Roles',
    description: menu?.description
      || '🪶 *Choose your path.* Pick the roles you want from the menu below — the raven will remember them for you.',
    fields: roleListFields(lines, 'No roles yet — an admin can add some with /role menu add.'),
    footer: 'Select a role below to add it • Select it again to remove it • Oracle Raven',
    ...opts,
  });
}

// Reaction-role (button) panel. `mappings` are reaction_roles rows;
// `roleNames` (Map or plain object, roleId -> name) is only a fallback
// label — the line itself mentions the role.
function buildReactionRoleEmbed({ title, intro, mappings, roleNames, exclusive }, opts = {}) {
  const nameOf = (id) => (roleNames instanceof Map ? roleNames.get(id) : roleNames?.[id]) || null;
  const lines = (mappings || []).map((m) => roleLine({
    emoji: m.emoji,
    roleId: m.role_id,
    label: nameOf(m.role_id),
    requirements: requirementText(m),
  }));
  const anyExclusive = exclusive || (mappings || []).some((m) => m.exclusive);
  return basePanelEmbed({
    title: title || 'Roles',
    description: intro || (anyExclusive
      ? '🪶 *Choose your path.* Pick one below — picking another switches it, and clicking your current pick again clears it.'
      : '🪶 *Choose your path.* Click a button below to toggle a role — the raven will remember them for you.'),
    fields: roleListFields(lines, 'No roles yet — an admin can add some with /reactionroles add.'),
    footer: anyExclusive
      ? 'Click a button to pick • Click it again to clear • Oracle Raven'
      : 'Click a button to add the role • Click it again to remove it • Oracle Raven',
    ...opts,
  });
}

// Recover the admin-written intro from a panel embed's description so a
// refresh can regenerate the list under it instead of stacking lists.
// Handles the current "**Available roles**" section and the legacy
// shapes: trailing "emoji → Role" lines and the old "No roles yet"
// placeholder.
function stripPanelList(description) {
  let text = String(description || '');
  const headingAt = text.indexOf(LIST_HEADING);
  if (headingAt !== -1) text = text.slice(0, headingAt);
  const lines = text.split('\n').filter((line) => {
    const l = line.trim();
    if (!l) return true;
    if (/^no roles yet/i.test(l.replace(/^[*_]+/, ''))) return false;
    if (/^.+ → .+$/.test(l) && !l.includes('<@&')) return false; // legacy "📣 → Announcements"
    return true;
  });
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Dropdown label: admins often type a short label ("Announce", "Bot",
// "Give") — when it is clearly an abbreviation of the role's real name
// (a prefix of the name or of one of its words), show the full name.
function betterOptionLabel(label, roleName) {
  const short = String(label || '').trim();
  const full = String(roleName || '').trim();
  if (!full || full.length <= short.length) return short || full;
  const s = short.toLowerCase();
  const words = full.toLowerCase().split(/\s+/);
  const isAbbreviation = full.toLowerCase().startsWith(s) || words.some((w) => w.startsWith(s));
  return isAbbreviation ? full : short;
}

module.exports = {
  LIST_HEADING, PANEL_COLOR, buildRoleMenuEmbed, buildReactionRoleEmbed, stripPanelList, betterOptionLabel, roleLine,
};
