// /norse (2.2.24): lore lookup, gods, realms, runes, casting, Hávamál
// verses and a quiz.
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { infoEmbed, errorEmbed, successEmbed } = require('../../utils/embeds');
const { GODS, REALMS, RUNES, HAVAMAL, QUIZ, LORE } = require('../../utils/norseContent');
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const find = (arr, q) => arr.find((x) => x.name.toLowerCase() === q.toLowerCase())
  || arr.find((x) => x.name.toLowerCase().includes(q.toLowerCase()));

module.exports = {
  data: new SlashCommandBuilder().setName('norse').setDescription('Norse lore, runes, gods and verses.')
    .addSubcommand((s) => s.setName('lore').setDescription('Look up a god, realm or creature')
      .addStringOption((o) => o.setName('name').setDescription('What to look up (blank = random)').setAutocomplete(true)))
    .addSubcommand((s) => s.setName('god').setDescription('A god of the Æsir or Vanir')
      .addStringOption((o) => o.setName('name').setDescription('Which god (blank = random)').setAutocomplete(true)))
    .addSubcommand((s) => s.setName('realm').setDescription('One of the Nine Realms')
      .addStringOption((o) => o.setName('name').setDescription('Which realm (blank = random)').setAutocomplete(true)))
    .addSubcommand((s) => s.setName('rune').setDescription('An Elder Futhark rune')
      .addStringOption((o) => o.setName('name').setDescription('Which rune (blank = random)').setAutocomplete(true)))
    .addSubcommand((s) => s.setName('cast').setDescription('Cast three runes — past, present, future'))
    .addSubcommand((s) => s.setName('verse').setDescription('A verse from the Hávamál'))
    .addSubcommand((s) => s.setName('daily').setDescription('Today\'s Hávamál verse (same for everyone)'))
    .addSubcommand((s) => s.setName('quiz').setDescription('Test your Norse knowledge')),
  async autocomplete(interaction) {
    const sub = interaction.options.getSubcommand();
    const focused = interaction.options.getFocused().toLowerCase();
    const pool = sub === 'god' ? GODS : sub === 'realm' ? REALMS : sub === 'rune' ? RUNES : LORE;
    const choices = pool.filter((x) => x.name.toLowerCase().includes(focused)).slice(0, 25)
      .map((x) => ({ name: x.name, value: x.name }));
    return interaction.respond(choices).catch(() => {});
  },
  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const name = interaction.options.getString('name');
    if (sub === 'lore' || sub === 'god' || sub === 'realm') {
      const pool = sub === 'god' ? GODS : sub === 'realm' ? REALMS : LORE;
      const entry = name ? find(pool, name) : pick(pool);
      if (!entry) return interaction.reply({ ephemeral: true, embeds: [errorEmbed('Not in the sagas', `No entry for "${name}". Try ${pool.slice(0, 5).map((x) => x.name).join(', ')}…`)] });
      const embed = infoEmbed(`ᚱ ${entry.name}`, entry.desc).setColor(0x8b5a2b);
      if (entry.title) embed.addFields({ name: 'Domain', value: entry.title });
      if (entry.kind) embed.setFooter({ text: entry.kind });
      return interaction.reply({ embeds: [embed] });
    }
    if (sub === 'rune') {
      const rune = name ? find(RUNES, name) : pick(RUNES);
      if (!rune) return interaction.reply({ ephemeral: true, embeds: [errorEmbed('Unknown rune', `No rune named "${name}".`)] });
      return interaction.reply({ embeds: [infoEmbed(`${rune.glyph} ${rune.name}`, rune.meaning).setColor(0x8b5a2b)] });
    }
    if (sub === 'cast') {
      const drawn = [...RUNES].sort(() => Math.random() - 0.5).slice(0, 3);
      const labels = ['Past', 'Present', 'Future'];
      const embed = infoEmbed('ᚱ Rune casting', drawn.map((r) => r.glyph).join('  ')).setColor(0x8b5a2b)
        .addFields(drawn.map((r, i) => ({ name: `${labels[i]} — ${r.glyph} ${r.name}`, value: r.meaning })));
      return interaction.reply({ embeds: [embed] });
    }
    if (sub === 'verse' || sub === 'daily') {
      let entry;
      if (sub === 'daily') {
        const day = Math.floor(Date.now() / 86_400_000);
        entry = HAVAMAL[day % HAVAMAL.length];
      } else entry = pick(HAVAMAL);
      return interaction.reply({ embeds: [infoEmbed(`📜 Hávamál ${entry.verse}${sub === 'daily' ? ' — verse of the day' : ''}`, `*${entry.text}*`).setColor(0x8b5a2b)] });
    }
    if (sub === 'quiz') {
      const item = pick(QUIZ);
      const order = item.a.map((text, i) => ({ text, correct: i === item.correct })).sort(() => Math.random() - 0.5);
      const row = new ActionRowBuilder().addComponents(order.map((opt, i) => new ButtonBuilder()
        .setCustomId(`norse-quiz-${i}`).setLabel(opt.text).setStyle(ButtonStyle.Secondary)));
      const msg = await interaction.reply({ embeds: [infoEmbed('ᚱ Norse quiz', item.q).setColor(0x8b5a2b)], components: [row], fetchReply: true });
      const collector = msg.createMessageComponentCollector({ time: 60_000 });
      collector.on('collect', async (btn) => {
        if (btn.user.id !== interaction.user.id) return btn.reply({ ephemeral: true, content: 'This quiz is not yours — run /norse quiz for your own.' }).catch(() => {});
        const chosen = order[Number(btn.customId.split('-').pop())];
        collector.stop();
        const answer = item.a[item.correct];
        await btn.update({
          embeds: [chosen.correct
            ? successEmbed('ᚱ Correct!', `${item.q}\n\n**${answer}** — well answered.`)
            : errorEmbed('ᚱ Wrong', `${item.q}\n\nThe answer was **${answer}**.`)],
          components: [],
        }).catch(() => {});
      });
      collector.on('end', async (_c, reason) => {
        if (reason === 'time') await interaction.editReply({ components: [] }).catch(() => {});
      });
      return undefined;
    }
    return undefined;
  },
};
