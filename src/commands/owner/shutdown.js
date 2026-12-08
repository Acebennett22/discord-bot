const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { requireOwner } = require('../../utils/ownerCheck');
const { infoEmbed } = require('../../utils/embeds');
const { detectProcessManager } = require('../../utils/processManager');

module.exports = {
  data: new SlashCommandBuilder().setName('shutdown').setDescription('Owner only: gracefully shut the bot down.'),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!(await requireOwner(interaction))) return;
    // 2.0.0 (L-28): shutdown is an intentional stop, so it still proceeds —
    // but warn clearly when nothing will bring the bot back.
    const manager = interaction.client.shard ? 'ShardingManager' : detectProcessManager();
    const warning = manager
      ? ''
      : '\n\n⚠️ **No process manager detected** (no PM2, systemd, or Docker restart policy) and the bot is unsharded — it will stay down until someone starts it manually.';
    await interaction.reply({ embeds: [infoEmbed('Shutting down', `🛑 Shutting down gracefully…${warning}`)], ephemeral });
    setTimeout(async () => {
      try {
        const db = require('../../utils/database');
        await db.closePool().catch(() => {});
        await interaction.client.destroy();
      } catch {}
      console.log('[shutdown] Graceful shutdown complete.');
      process.exit(0);
    }, 1000);
  },
};
const { ephemeralReplies } = require('../../utils/ephemeral');
