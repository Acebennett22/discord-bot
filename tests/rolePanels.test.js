require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const { missingPanelPermissions, panelChannelError } = require('../src/utils/panelChannel');

// Regression (3.2.4): /reactionroles setup and /role menu create in the
// support server's read-only #roles channel both returned the generic
// "Something went wrong running that command." A channel @everyone deny
// on Send Messages blocks the bot too (no allow overwrite for its
// role), so channel.send() threw Missing Permissions into the
// dispatcher. Both commands now check the bot's effective channel
// permissions first and name what is missing; role-menu create checks
// before its DB insert so no orphan menu row is left behind.
const db = require('../src/utils/database');
const reactionRolesSetup = require('../src/commands/reactionroles/reactionroles-setup');
const roleMenu = require('../src/commands/roles/rolemenu');

function fakeChannel(granted) {
  const flags = new Set(granted);
  return {
    id: '1585733557848899656',
    sent: 0,
    isTextBased: () => true,
    permissionsFor: () => ({ has: (flag) => flags.has(flag) }),
    async send() { this.sent += 1; throw new Error('Missing Permissions'); },
  };
}

function fakeInteraction(channel, subcommand) {
  const replies = [];
  return {
    guildId: '1585733557848899656',
    channel,
    guild: { members: { me: { id: 'bot' } }, roles: { cache: { find: () => null } } },
    options: {
      getSubcommand: () => subcommand,
      getChannel: () => null,
      getString: (name) => (name === 'title' ? 'Roles' : null),
      getBoolean: () => false,
    },
    async reply(payload) { replies.push(payload); return payload; },
    replies,
  };
}

function replyText(interaction) {
  const embed = interaction.replies[0].embeds[0];
  return `${embed.data.title} ${embed.data.description}`;
}

describe('panel channel permission check', () => {
  test('read-only channel reports Send Messages (and Embed Links) missing', () => {
    const channel = fakeChannel([PermissionFlagsBits.ViewChannel]);
    assert.deepEqual(missingPanelPermissions(channel, {}), ['Send Messages', 'Embed Links']);
    assert.match(panelChannelError(channel, ['Send Messages']), /read-only channel/);
  });

  test('fully granted channel reports nothing missing', () => {
    const channel = fakeChannel([
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.EmbedLinks,
    ]);
    assert.deepEqual(missingPanelPermissions(channel, {}), []);
  });

  test('non-text channel reports everything missing', () => {
    assert.equal(missingPanelPermissions({ id: '1' }, {}).length, 3);
  });
});

describe('role panel commands in a read-only channel', () => {
  test('/reactionroles setup names the missing permission instead of throwing', async () => {
    const channel = fakeChannel([PermissionFlagsBits.ViewChannel]);
    const interaction = fakeInteraction(channel);
    await reactionRolesSetup.execute(interaction);
    assert.equal(channel.sent, 0);
    assert.match(replyText(interaction), /Cannot post there/);
    assert.match(replyText(interaction), /Send Messages/);
  });

  test('/role menu create names the missing permission and never posts', async () => {
    const original = db.isEnabled;
    db.isEnabled = () => true;
    try {
      const channel = fakeChannel([PermissionFlagsBits.ViewChannel]);
      const interaction = fakeInteraction(channel, 'create');
      await roleMenu.execute(interaction);
      assert.equal(channel.sent, 0);
      assert.match(replyText(interaction), /Cannot post there/);
      assert.match(replyText(interaction), /Send Messages/);
    } finally {
      db.isEnabled = original;
    }
  });
});
