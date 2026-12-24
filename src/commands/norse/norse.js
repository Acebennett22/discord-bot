// /norse (2.2.24): lore lookup, gods, realms, runes, casting, Hávamál
// verses and a quiz.
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, ChannelType } = require('discord.js');
const { infoEmbed, errorEmbed, successEmbed } = require('../../utils/embeds');
const { GODS, REALMS, RUNES, HAVAMAL, QUIZ, LORE, BLOTS, SAGAS, KENNINGS, NAME_PARTS, GOD_QUIZ } = require('../../utils/norseContent');
const { setDailyChannel, clearDailyChannel } = require('../../utils/norseDaily');
const { ephemeralReplies } = require('../../utils/ephemeral');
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
    .addSubcommand((s) => s.setName('quiz').setDescription('Test your Norse knowledge'))
    .addSubcommand((s) => s.setName('dailysetup').setDescription('Auto-post the daily verse (admin)')
      .addChannelOption((o) => o.setName('channel').setDescription('Channel for the daily verse (blank = turn off)').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('blots').setDescription('Upcoming blot / pagan holidays'))
    .addSubcommand((s) => s.setName('kenning').setDescription('A random kenning'))
    .addSubcommand((s) => s.setName('name').setDescription('Generate a Norse name with its meaning'))
    .addSubcommand((s) => s.setName('whichgod').setDescription('Which god are you?'))
    .addSubcommand((s) => s.setName('yggdrasil').setDescription('The Nine Realms on the World Tree'))
    .addSubcommand((s) => s.setName('saga').setDescription('A saga summary')
      .addStringOption((o) => o.setName('name').setDescription('Which saga (blank = random)').setAutocomplete(true)))
    .addSubcommand((s) => s.setName('runeday').setDescription('Rune of the day'))
    .addSubcommand((s) => s.setName('ragnarok').setDescription('Simulate Ragnarök with mentioned players')
      .addStringOption((o) => o.setName('players').setDescription('Mention players (default: 8 random members)').setMaxLength(1000))),
  async autocomplete(interaction) {
    const sub = interaction.options.getSubcommand();
    const focused = interaction.options.getFocused().toLowerCase();
    const pool = sub === 'god' ? GODS : sub === 'realm' ? REALMS : sub === 'rune' ? RUNES : sub === 'saga' ? SAGAS : LORE;
    const choices = pool.filter((x) => x.name.toLowerCase().includes(focused)).slice(0, 25)
      .map((x) => ({ name: x.name, value: x.name }));
    return interaction.respond(choices).catch(() => {});
  },
  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    const sub = interaction.options.getSubcommand();
    const name = interaction.options.getString('name');
    if (sub === 'lore' || sub === 'god' || sub === 'realm') {
      const pool = sub === 'god' ? GODS : sub === 'realm' ? REALMS : LORE;
      const entry = name ? find(pool, name) : pick(pool);
      if (!entry) return interaction.reply({ ephemeral, embeds: [errorEmbed('Not in the sagas', `No entry for "${name}". Try ${pool.slice(0, 5).map((x) => x.name).join(', ')}…`)] });
      const embed = infoEmbed(`ᚱ ${entry.name}`, entry.desc).setColor(0x8b5a2b);
      if (entry.title) embed.addFields({ name: 'Domain', value: entry.title });
      if (entry.kind) embed.setFooter({ text: entry.kind });
      return interaction.reply({ embeds: [embed] });
    }
    if (sub === 'rune') {
      const rune = name ? find(RUNES, name) : pick(RUNES);
      if (!rune) return interaction.reply({ ephemeral, embeds: [errorEmbed('Unknown rune', `No rune named "${name}".`)] });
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
      const response = await interaction.reply({ embeds: [infoEmbed('ᚱ Norse quiz', item.q).setColor(0x8b5a2b)], components: [row], withResponse: true });
      const msg = response.resource.message;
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

    if (sub === 'dailysetup') {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        return interaction.reply({ ephemeral, embeds: [errorEmbed('Admins only', 'You need Manage Server to set the daily verse channel.')] });
      }
      const channel = interaction.options.getChannel('channel');
      if (!channel) {
        await clearDailyChannel(interaction.guildId);
        return interaction.reply({ ephemeral, embeds: [successEmbed('Daily verse off', 'The daily Hávamál verse will no longer auto-post.')] });
      }
      const ok = await setDailyChannel(interaction.guildId, channel.id);
      return interaction.reply({ ephemeral, embeds: [ok
        ? successEmbed('Daily verse set', `The Hávamál verse of the day will post in ${channel} each morning.`)
        : errorEmbed('Database unavailable', 'Daily verse setup needs MySQL.')] });
    }
    if (sub === 'blots') {
      const now = new Date();
      const upcoming = BLOTS.map((b) => {
        let when = new Date(now.getFullYear(), b.month - 1, b.day);
        if (when < now) when = new Date(now.getFullYear() + 1, b.month - 1, b.day);
        return { ...b, when };
      }).sort((a, b) => a.when - b.when);
      return interaction.reply({ embeds: [infoEmbed('🔥 Blot calendar', upcoming.map((b) => `**${b.name}** — <t:${Math.floor(b.when.getTime() / 1000)}:D>\n${b.desc}`).join('\n\n')).setColor(0x8b5a2b)] });
    }
    if (sub === 'kenning') {
      const [kenning, meaning] = pick(KENNINGS);
      return interaction.reply({ embeds: [infoEmbed('🪶 Kenning', `**${kenning}** — ${meaning}`).setColor(0x8b5a2b)] });
    }
    if (sub === 'name') {
      const [f, fm] = pick(NAME_PARTS.first);
      const [l, lm] = pick(NAME_PARTS.second);
      return interaction.reply({ embeds: [infoEmbed('ᚱ Norse name', `**${f}${l}**\n${f} = ${fm} · ${l} = ${lm}`).setColor(0x8b5a2b)] });
    }
    if (sub === 'yggdrasil') {
      const tree = [
        '```',
        '          Asgard · Alfheim · Vanaheim',
        '                    |',
        '   Jötunheim ——  Midgard  —— Svartalfheim',
        '                    |',
        '        Niflheim · Helheim · Muspelheim',
        '```',
        'Yggdrasil, the World Tree, holds the Nine Realms. Its three roots reach to the well of Urd, the well of Mímir, and Hvergelmir. Níðhöggr gnaws below, an eagle sits above, and Ratatoskr carries insults between them.',
      ].join('\n');
      return interaction.reply({ embeds: [infoEmbed('🌳 Yggdrasil — the Nine Realms', tree).setColor(0x8b5a2b)] });
    }
    if (sub === 'saga') {
      const entry = name ? find(SAGAS, name) : pick(SAGAS);
      if (!entry) return interaction.reply({ ephemeral, embeds: [errorEmbed('Unknown saga', `No saga matching "${name}".`)] });
      return interaction.reply({ embeds: [infoEmbed(`📖 ${entry.name}`, entry.desc).setColor(0x8b5a2b)] });
    }
    if (sub === 'runeday') {
      const day = Math.floor(Date.now() / 86_400_000);
      const rune = RUNES[day % RUNES.length];
      return interaction.reply({ embeds: [infoEmbed(`${rune.glyph} ${rune.name} — rune of the day`, rune.meaning).setColor(0x8b5a2b)] });
    }
    if (sub === 'ragnarok') {
      await interaction.deferReply().catch(() => {});
      const mentioned = [...(interaction.options.getString('players') || '').matchAll(/<@!?(\d+)>/g)].map((m) => m[1]);
      let members = [];
      if (mentioned.length >= 2) {
        for (const id of [...new Set(mentioned)].slice(0, 16)) {
          const m = await interaction.guild.members.fetch(id).catch(() => null);
          if (m && !m.user.bot) members.push(m);
        }
      } else {
        const all = await interaction.guild.members.fetch().catch(() => null);
        if (all) members = [...all.values()].filter((m) => !m.user.bot).sort(() => Math.random() - 0.5).slice(0, 8);
      }
      if (members.length < 2) return interaction.editReply({ embeds: [errorEmbed('Not enough warriors', 'Mention at least 2 members.')] });
      const fates = ['was swallowed by Fenrir', 'fell to the fire of Surtr', 'drowned in the venom of Jörmungandr', 'was crushed by a falling star', 'burned as the sky split', 'was taken by the hound of Hel Garmr', 'fell beneath the the prow of Naglfar', 'was frozen in the last storm of Fimbulwinter'];
      const alive = [...members];
      const lines = ['🌑 Fimbulwinter ends. The Gjallarhorn sounds…'];
      while (alive.length > 1) {
        const victim = alive.splice(Math.floor(Math.random() * alive.length), 1)[0];
        lines.push(`${victim} ${pick(fates)}.`);
      }
      lines.push(`🌅 **${alive[0]}** survives Ragnarök and walks the green earth anew!`);
      return interaction.editReply({
        content: members.map((m) => `${m}`).join(' ').slice(0, 1900),
        embeds: [infoEmbed('⚔️ Ragnarök', lines.join('\n')).setColor(0x8b5a2b)],
        allowedMentions: { users: members.map((m) => m.id) },
      });
    }
    if (sub === 'whichgod') {
      const scores = {};
      let step = 0;
      const ask = async (btn) => {
        if (step >= GOD_QUIZ.length) {
          const god = Object.entries(scores).sort((a, b) => b[1] - a[1])[0][0];
          const entry = GODS.find((g) => g.name === god);
          const payload = { embeds: [infoEmbed(`ᚱ You are ${god}`, `**${entry.title}**\n${entry.desc}`).setColor(0x8b5a2b)], components: [] };
          return btn ? btn.update(payload) : interaction.reply(payload);
        }
        const item = GOD_QUIZ[step];
        const row = new ActionRowBuilder().addComponents(item.opts.map(([label], i) => new ButtonBuilder()
          .setCustomId(`norse-god-${step}-${i}`).setLabel(label).setStyle(ButtonStyle.Secondary)));
        const payload = { embeds: [infoEmbed(`ᚱ Which god are you? (${step + 1}/${GOD_QUIZ.length})`, item.q).setColor(0x8b5a2b)], components: [row] };
        let msg;
        if (btn) msg = (await btn.update({ ...payload, withResponse: true })).resource.message;
        else msg = (await interaction.reply({ ...payload, withResponse: true })).resource.message;
        const btn2 = await msg.awaitMessageComponent({ time: 60_000, filter: (b) => b.user.id === interaction.user.id }).catch(() => null);
        if (!btn2) return interaction.editReply({ components: [] }).catch(() => {});
        const god = item.opts[Number(btn2.customId.split('-').pop())][1];
        scores[god] = (scores[god] || 0) + 1;
        step += 1;
        return ask(btn2);
      };
      return ask(null);
    }
    return undefined;
  },
};
