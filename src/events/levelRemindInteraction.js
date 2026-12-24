// "Remind me" button on level-up messages: stores a reminder and DMs the
// member when they reach that reward level (see leveling.js awardXp).
const { Events } = require('discord.js');
const { isBlacklisted } = require('../utils/blacklist');
const db = require('../utils/database');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { ephemeralReplies } = require('../utils/ephemeral');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (await isBlacklisted(interaction.user?.id, interaction.guildId)) return;
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!interaction.isButton() || !interaction.customId.startsWith('levelremind:')) return;
    const [, levelStr, roleId] = interaction.customId.split(':');
    const targetLevel = parseInt(levelStr, 10);
    if (!db.isEnabled() || Number.isNaN(targetLevel) || !roleId) {
      return interaction.reply({ephemeral, embeds: [errorEmbed('Could not set reminder', 'Something went wrong — try again.')] });
    }
    // L-34: one INSERT with ON DUPLICATE KEY UPDATE against the new
    // UNIQUE KEY (guild_id, user_id, target_level) — the old
    // check-then-insert raced with itself on a double-click and created
    // duplicate rows (and duplicate DMs). The SELECT is gone; the
    // unique key is the guard, and a re-click just refreshes the row.
    await db.query(
      'INSERT INTO level_reminders (guild_id, user_id, target_level, role_id) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE role_id = VALUES(role_id)',
      [interaction.guildId, interaction.user.id, targetLevel, roleId],
    );
    const role = interaction.guild.roles.cache.get(roleId);
    return interaction.reply({ephemeral,
      embeds: [successEmbed('Reminder set!', `🔔 I'll DM you when you hit **level ${targetLevel}** — that's when you earn the **${role ? role.name : 'reward'}** role.`)],
    });
  },
};
