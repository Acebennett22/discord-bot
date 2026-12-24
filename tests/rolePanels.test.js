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

const { buildRoleMenuEmbed, stripPanelList, betterOptionLabel, PANEL_COLOR } = require('../src/utils/rolePanelEmbed');
const { buildMenuComponents } = require('../src/utils/roleMenus');
const { panelEmbedFromExisting } = require('../src/utils/reactionRoles');

// 3.2.5: Longhouse-style panels in Oracle Raven brand colors/logo.
// The live Notify menu read "No roles yet" with five options because
// add/remove only refreshed the dropdown, never the embed.
describe('role panel embed (3.2.5)', () => {
  const items = [
    { emoji: '📣', role_id: '111', label: 'Announce', description: 'Server announcements' },
    { emoji: '🤖', role_id: '222', label: 'Bot' },
    { emoji: '🎁', role_id: '333', label: 'Give', required_role_id: '999', min_level: 5 },
  ];

  test('populated menu lists every role in a field, no stale placeholder', () => {
    const embed = buildRoleMenuEmbed({ title: 'Notify' }, items).toJSON();
    assert.equal(embed.title, '🎭 Notify');
    assert.equal(embed.color, PANEL_COLOR);
    assert.equal(embed.color, 0xa36ad8); // dashboard --primary
    assert.match(embed.description, /Choose your path/);
    assert.equal(embed.fields.length, 1);
    assert.match(embed.fields[0].value, /📣 <@&111> — Server announcements/);
    assert.match(embed.fields[0].value, /🤖 <@&222>/);
    assert.match(embed.fields[0].value, /🔒 needs <@&999>, level 5\+/);
    assert.doesNotMatch(JSON.stringify(embed), /No roles yet/);
    assert.match(embed.footer.text, /Select a role below to add it/);
    assert.match(embed.footer.icon_url, /oracle-raven-logo\.png$/);
    assert.match(embed.thumbnail.url, /oracle-raven-logo\.png$/);
  });

  test('empty menu shows the placeholder only when truly empty', () => {
    const embed = buildRoleMenuEmbed({ title: 'Notify' }, []).toJSON();
    assert.match(embed.fields[0].value, /No roles yet/);
  });

  test('admin description is kept as the flavor text', () => {
    const embed = buildRoleMenuEmbed({ title: 'Notify', description: 'Ping roles!' }, items).toJSON();
    assert.equal(embed.description, 'Ping roles!');
  });

  test('reaction panel lists mappings and preserves title/intro/custom color', () => {
    const existing = { title: '🎭 Colors', description: 'Pick a color.\n\n🔴 → Red\n🔵 → Blue', color: 0x123456 };
    const embed = panelEmbedFromExisting(existing, [
      { emoji: '🔴', role_id: '111' }, { emoji: '🔵', role_id: '222', exclusive: 1 },
    ], null).toJSON();
    assert.equal(embed.title, '🎭 Colors');
    assert.equal(embed.description, 'Pick a color.');
    assert.equal(embed.color, 0x123456);
    assert.match(embed.fields[0].value, /🔴 <@&111>\n🔵 <@&222>/);
    assert.match(embed.footer.text, /Click a button to pick/);
  });

  test('stripPanelList recovers intro from legacy and current shapes', () => {
    assert.equal(stripPanelList('Intro.\n\n*No roles yet — add some.*'), 'Intro.');
    assert.equal(stripPanelList('Intro.\n\n📣 → Announcements'), 'Intro.');
    assert.equal(stripPanelList('Intro.\n\n**Available roles**\n📣 <@&111>'), 'Intro.');
    assert.equal(stripPanelList('Just intro.'), 'Just intro.');
  });

  test('abbreviated dropdown labels expand to the full role name', () => {
    assert.equal(betterOptionLabel('Announce', 'Announcements'), 'Announcements');
    assert.equal(betterOptionLabel('Bot', 'Bot Updates'), 'Bot Updates');
    assert.equal(betterOptionLabel('Give', 'Giveaways'), 'Giveaways');
    assert.equal(betterOptionLabel('Stream', 'Stream Alerts'), 'Stream Alerts');
    assert.equal(betterOptionLabel('Events', 'Events'), 'Events');
    assert.equal(betterOptionLabel('Pings', 'Announcements'), 'Pings'); // custom label kept
    const row = buildMenuComponents(2, [{ ...items[0], role_name: 'Announcements' }])[0].toJSON();
    assert.equal(row.components[0].options[0].label, 'Announcements');
  });

  test('long lists chunk across fields within Discord limits', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      emoji: '🔹', role_id: String(100 + i), label: `Role ${i}`, description: 'x'.repeat(100),
    }));
    const embed = buildRoleMenuEmbed({ title: 'Big' }, many).toJSON();
    assert.ok(embed.fields.length > 1);
    for (const f of embed.fields) assert.ok(f.value.length <= 1024);
  });
});
