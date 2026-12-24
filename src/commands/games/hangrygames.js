const { SlashCommandBuilder } = require('discord.js');
const { infoEmbed, errorEmbed } = require('../../utils/embeds');
const { simulateHangry, recordHangryWin, recordHangryGame } = require('../../utils/games');
const { animateReply, progressBar } = require('../../utils/animate');
const { isOwner } = require('../../utils/ownerCheck');
const { ephemeralReplies } = require('../../utils/ephemeral');
module.exports = {
  data: new SlashCommandBuilder().setName('hangrygames').setDescription('Simulate a battle royale for the last burger.')
    .addStringOption((o) => o.setName('players').setDescription('Mention players (default: 12 random members)').setMaxLength(1000))
    .addStringOption((o) => o.setName('prize').setDescription('What the winner gets').setMaxLength(100)),
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const mentioned = [...(interaction.options.getString('players') || '').matchAll(/<@!?(\d+)>/g)].map((m) => m[1]);
    let members = [];
    if (mentioned.length >= 2) {
      for (const id of [...new Set(mentioned)].slice(0, 24)) {
        const m = await interaction.guild.members.fetch(id).catch(() => null);
        if (m && !m.user.bot) members.push(m);
      }
    } else {
      const all = await interaction.guild.members.fetch().catch(() => null);
      if (all) members = [...all.values()].filter((m) => !m.user.bot).sort(() => Math.random() - 0.5).slice(0, 12);
    }
    if (members.length < 2) {
      return interaction.reply({ ephemeral, embeds: [errorEmbed('Not enough players', 'Mention at least 2 members, or make sure the server has members I can see.')] });
    }
    const prize = interaction.options.getString('prize') || 'the last burger 🍔';
    const { winner, draw, rounds } = simulateHangry(members.map((m) => m.displayName), members.find((m) => isOwner(m.id))?.displayName);
    const winnerMember = members.find((m) => m.displayName === winner);
    await recordHangryGame(interaction.guildId, members.map((m) => m.id));
    if (winnerMember) await recordHangryWin(interaction.guildId, winnerMember.id);
    const shown = rounds.slice(0, 10);
    const roundFields = (list) => list.map((r) => ({
      name: `Round ${r.round} (${r.remaining} left)`,
      value: r.lines.join('\n').slice(0, 1024),
    }));
    const frame = (list, extra) => infoEmbed('🍔 The Hangry Games',
      `${members.length} tributes entered. Winner takes ${prize}!\n${progressBar(members.length - (list[list.length - 1]?.remaining ?? members.length), members.length - 1)} ${list[list.length - 1]?.remaining ?? members.length} left`,
      roundFields(list)).setColor(0xffa500).addFields(extra || []);
    const half = Math.max(1, Math.ceil(shown.length / 2));
    const frames = [
      frame([], [{ name: '🎺 The tributes enter…', value: members.map((m) => `${m}`).join(' ').slice(0, 1024) }]),
      frame(shown.slice(0, half)),
      frame(shown, [draw ? { name: '🤝 Draw', value: `**${draw[0]}** and **${draw[1]}** draw — nobody gets ${prize}!` } : { name: '🏆 Winner', value: winnerMember ? `${winnerMember} wins ${prize}!` : `**${winner}** wins ${prize}!` }]),
    ];
    return animateReply(interaction, frames, { content: members.map((m) => `${m}`).join(' ').slice(0, 1900), allowedMentions: { users: members.map((m) => m.id) } });
  },
};
