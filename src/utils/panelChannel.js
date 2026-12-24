// Panel-posting channel check (3.2.4). Commands that post a panel
// message (reaction roles, role menus) used to call channel.send()
// unchecked: in a read-only channel — @everyone denied Send Messages,
// with no overwrite granting the bot an exception — Discord refused
// with Missing Permissions, the throw reached the dispatcher, and the
// admin only saw the generic "Something went wrong running that
// command." The bot's base permissions do not save it here: a channel
// @everyone deny applies to the bot too unless a role/member overwrite
// allows it back. Check the bot's effective permissions in the target
// channel first and name what is missing instead.
const { PermissionFlagsBits } = require('discord.js');

const REQUIRED = [
  [PermissionFlagsBits.ViewChannel, 'View Channel'],
  [PermissionFlagsBits.SendMessages, 'Send Messages'],
  [PermissionFlagsBits.EmbedLinks, 'Embed Links'],
];

// Names of the panel-posting permissions the bot lacks in `channel`
// ([] when it can post). A channel that cannot hold messages at all
// (category, voice without text) reports every permission missing.
function missingPanelPermissions(channel, me) {
  if (!channel || typeof channel.send !== 'function'
    || (typeof channel.isTextBased === 'function' && !channel.isTextBased())) {
    return REQUIRED.map(([, name]) => name);
  }
  const perms = typeof channel.permissionsFor === 'function'
    ? channel.permissionsFor(me)
    : null;
  if (!perms) return REQUIRED.map(([, name]) => name);
  return REQUIRED.filter(([flag]) => !perms.has(flag)).map(([, name]) => name);
}

// User-facing explanation for a non-empty missing list.
function panelChannelError(channel, missing) {
  return `I can't post the panel in <#${channel.id}> — I'm missing **${missing.join(', ')}** there. `
    + 'A read-only channel (@everyone denied Send Messages) blocks me too unless my role has an allow overwrite in that channel. '
    + 'Grant my role View Channel, Send Messages, and Embed Links in that channel, then run the command again.';
}

module.exports = { missingPanelPermissions, panelChannelError };
