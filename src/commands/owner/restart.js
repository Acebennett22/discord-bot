const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { requireOwner } = require('../../utils/ownerCheck');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { detectProcessManager } = require('../../utils/processManager');

module.exports = {
  data: new SlashCommandBuilder().setName('restart').setDescription('Owner only: restart this shard/bot.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireOwner(interaction))) return;
    // 2.0.0 (L-28): unsharded with no process manager, exiting means the
    // bot stays down until someone starts it again manually — refuse
    // instead of causing a self-inflicted outage.
    if (!interaction.client.shard && !detectProcessManager()) {
      return interaction.reply({ embeds: [errorEmbed('Restart refused', '⚠️ This bot is running unsharded with no process manager detected (no PM2, systemd, or Docker restart policy). Restarting now would leave the bot **down until someone starts it manually**. Start it under a process manager (or sharded) and try again.')], ephemeral });
    }
    await interaction.reply({ embeds: [infoEmbed('Restarting', '🔄 Restarting… I\'ll be right back.')], ephemeral });
    // Give the reply a moment to send before tearing down.
    setTimeout(async () => {
      try {
        if (interaction.client.shard) {
          // Sharded: respawn just this shard; the ShardingManager keeps the rest up.
          await interaction.client.shard.respawn();
        } else {
          // Unsharded: destroy the client and exit — a process manager
          // (pm2, systemd, Docker restart policy) should bring it back.
          // Without one, the bot stays down until started again manually.
          const db = require('../../utils/database');
          await db.closePool().catch(() => {});
          await interaction.client.destroy();
          console.log('[restart] Unsharded restart requested — exiting. Start the bot again (or use a process manager for auto-restart).');
          process.exit(0);
        }
      } catch (err) {
        console.error('[restart] failed:', err.message);
      }
    }, 1000);
  },
};
const { ephemeralReplies } = require('../../utils/ephemeral');
