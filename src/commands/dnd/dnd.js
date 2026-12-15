// Dungeons & Dragons tools for the table (2.2.0): dice rolls with
// advantage/disadvantage, ability/skill checks, character sheets, HP
// tracking, a per-channel initiative tracker, and SRD spell lookups.
// One character sheet per member per server; initiative is per channel.
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed, infoEmbed } = require('../../utils/embeds');
const db = require('../../utils/database');
const { ephemeralReplies } = require('../../utils/ephemeral');
const {
  ABILITIES, ABILITY_NAMES, SKILL_NAMES, titleCase,
  abilityModifier, proficiencyBonus, formatModifier,
  parseDiceExpression, rollDice, diceLabel,
  parseCheck, parseProficientSkills,
  characterSheetEmbed, lookupSpell, spellEmbed,
} = require('../../utils/dnd');

const isAdmin = (interaction) => interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);

async function getCharacter(guildId, userId) {
  const rows = await db.query(
    'SELECT * FROM dnd_characters WHERE guild_id = ? AND user_id = ?',
    [guildId, userId],
  );
  return rows?.[0] || null;
}

// Display name for an initiative entry: character name if the member has
// a sheet, else their server display name, else their username.
async function displayNameFor(interaction, user) {
  const sheet = await getCharacter(interaction.guildId, user.id);
  if (sheet) return sheet.name;
  if (user.id === interaction.user.id) return interaction.member?.displayName || user.username;
  try {
    const member = await interaction.guild.members.fetch(user.id);
    return member.displayName || user.username;
  } catch {
    return user.username;
  }
}


module.exports = {
  data: new SlashCommandBuilder()
    .setName('dnd')
    .setDescription('Dungeons & Dragons tools for the table.')
    .setDMPermission(false)
    .addSubcommand((s) => s.setName('roll').setDescription('Roll dice, e.g. 2d6+3 or d20 — with advantage/disadvantage on d20 rolls.')
      .addStringOption((o) => o.setName('dice').setDescription('Dice expression, e.g. 2d6+3, d20, 4d8-1').setRequired(true))
      .addBooleanOption((o) => o.setName('advantage').setDescription('Roll the d20 twice, keep the higher (d20 rolls only)'))
      .addBooleanOption((o) => o.setName('disadvantage').setDescription('Roll the d20 twice, keep the lower (d20 rolls only)')))
    .addSubcommand((s) => s.setName('check').setDescription('Roll an ability or skill check, using your character sheet if you have one.')
      .addStringOption((o) => o.setName('check').setDescription('Ability (str, dex, con, int, wis, cha) or skill (e.g. Athletics, Perception)').setRequired(true))
      .addBooleanOption((o) => o.setName('advantage').setDescription('Roll the d20 twice, keep the higher'))
      .addBooleanOption((o) => o.setName('disadvantage').setDescription('Roll the d20 twice, keep the lower'))
      .addIntegerOption((o) => o.setName('bonus').setDescription('Extra modifier to add').setMinValue(-100).setMaxValue(100)))
    .addSubcommandGroup((g) => g.setName('character').setDescription('Your character sheet in this server.')
      .addSubcommand((s) => s.setName('create').setDescription('Create your character sheet.')
        .addStringOption((o) => o.setName('name').setDescription('Character name').setRequired(true))
        .addStringOption((o) => o.setName('class').setDescription('Character class, e.g. Fighter, Wizard').setRequired(true))
        .addIntegerOption((o) => o.setName('level').setDescription('Level (default 1)').setMinValue(1).setMaxValue(20))
        .addStringOption((o) => o.setName('race').setDescription('Character race, e.g. Elf, Dwarf'))
        .addIntegerOption((o) => o.setName('hp').setDescription('Max hit points (default 10)').setMinValue(1).setMaxValue(999))
        .addIntegerOption((o) => o.setName('ac').setDescription('Armor class (default 10)').setMinValue(1).setMaxValue(50))
        .addIntegerOption((o) => o.setName('str').setDescription('Strength (default 10)').setMinValue(3).setMaxValue(30))
        .addIntegerOption((o) => o.setName('dex').setDescription('Dexterity (default 10)').setMinValue(3).setMaxValue(30))
        .addIntegerOption((o) => o.setName('con').setDescription('Constitution (default 10)').setMinValue(3).setMaxValue(30))
        .addIntegerOption((o) => o.setName('int').setDescription('Intelligence (default 10)').setMinValue(3).setMaxValue(30))
        .addIntegerOption((o) => o.setName('wis').setDescription('Wisdom (default 10)').setMinValue(3).setMaxValue(30))
        .addIntegerOption((o) => o.setName('cha').setDescription('Charisma (default 10)').setMinValue(3).setMaxValue(30))
        .addStringOption((o) => o.setName('skills').setDescription('Proficient skills, comma-separated (e.g. Athletics, Perception)')))
      .addSubcommand((s) => s.setName('view').setDescription('View a character sheet.')
        .addUserOption((o) => o.setName('user').setDescription('Whose sheet to view (default: yours)')))
      .addSubcommand((s) => s.setName('edit').setDescription('Change your character sheet (only the fields you give).')
        .addStringOption((o) => o.setName('name').setDescription('New character name'))
        .addStringOption((o) => o.setName('class').setDescription('New character class'))
        .addIntegerOption((o) => o.setName('level').setDescription('New level').setMinValue(1).setMaxValue(20))
        .addStringOption((o) => o.setName('race').setDescription('New character race'))
        .addIntegerOption((o) => o.setName('hp').setDescription('New max hit points').setMinValue(1).setMaxValue(999))
        .addIntegerOption((o) => o.setName('ac').setDescription('New armor class').setMinValue(1).setMaxValue(50))
        .addIntegerOption((o) => o.setName('str').setDescription('New Strength').setMinValue(3).setMaxValue(30))
        .addIntegerOption((o) => o.setName('dex').setDescription('New Dexterity').setMinValue(3).setMaxValue(30))
        .addIntegerOption((o) => o.setName('con').setDescription('New Constitution').setMinValue(3).setMaxValue(30))
        .addIntegerOption((o) => o.setName('int').setDescription('New Intelligence').setMinValue(3).setMaxValue(30))
        .addIntegerOption((o) => o.setName('wis').setDescription('New Wisdom').setMinValue(3).setMaxValue(30))
        .addIntegerOption((o) => o.setName('cha').setDescription('New Charisma').setMinValue(3).setMaxValue(30))
        .addStringOption((o) => o.setName('skills').setDescription('New proficient skills, comma-separated')))
      .addSubcommand((s) => s.setName('delete').setDescription('Delete your character sheet.')))
    .addSubcommandGroup((g) => g.setName('hp').setDescription('Hit points on your character sheet.')
      .addSubcommand((s) => s.setName('damage').setDescription('Take damage.')
        .addIntegerOption((o) => o.setName('amount').setDescription('Damage taken').setMinValue(1).setMaxValue(999).setRequired(true))
        .addUserOption((o) => o.setName('user').setDescription('Admin only: apply to another member instead')))
      .addSubcommand((s) => s.setName('heal').setDescription('Heal hit points.')
        .addIntegerOption((o) => o.setName('amount').setDescription('HP healed').setMinValue(1).setMaxValue(999).setRequired(true))
        .addUserOption((o) => o.setName('user').setDescription('Admin only: apply to another member instead')))
      .addSubcommand((s) => s.setName('set').setDescription('Set current hit points directly.')
        .addIntegerOption((o) => o.setName('current').setDescription('New current HP').setMinValue(0).setMaxValue(999).setRequired(true))
        .addUserOption((o) => o.setName('user').setDescription('Admin only: apply to another member instead'))))
    .addSubcommandGroup((g) => g.setName('initiative').setDescription('Combat initiative order for this channel.')
      .addSubcommand((s) => s.setName('add').setDescription('Join the initiative order (rolls d20 + modifier, or use a known value).')
        .addIntegerOption((o) => o.setName('value').setDescription('Known initiative total — enter it instead of rolling').setMinValue(-10).setMaxValue(99))
        .addIntegerOption((o) => o.setName('modifier').setDescription('Initiative modifier (default: your Dexterity modifier)').setMinValue(-10).setMaxValue(20))
        .addUserOption((o) => o.setName('user').setDescription('Admin only: add another member instead')))
      .addSubcommand((s) => s.setName('list').setDescription('Show the initiative order for this channel.'))
      .addSubcommand((s) => s.setName('remove').setDescription('Leave the initiative order.')
        .addUserOption((o) => o.setName('user').setDescription('Admin only: remove another member instead')))
      .addSubcommand((s) => s.setName('clear').setDescription('Admin only: clear the whole initiative order for this channel.')))
    .addSubcommand((s) => s.setName('spell').setDescription('Look up a D&D 5e spell from the SRD.')
      .addStringOption((o) => o.setName('name').setDescription('Spell name, e.g. Fireball').setRequired(true))),

  async execute(interaction) {
    const ephemeral = await ephemeralReplies(interaction.guildId);
    if (!db.isEnabled()) return interaction.reply({ ephemeral, embeds: [errorEmbed('Database unavailable', 'D&D needs MySQL.')] });
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();
    const key = group ? `${group} ${sub}` : sub;

    // -- /dnd roll -----------------------------------------------------------
    if (key === 'roll') {
      // Rolls are shared at the table — always public.
      const pub = false;
      const dice = interaction.options.getString('dice');
      const advantage = interaction.options.getBoolean('advantage') || false;
      const disadvantage = interaction.options.getBoolean('disadvantage') || false;
      if (advantage && disadvantage) {
        return interaction.reply({ ephemeral: pub, embeds: [errorEmbed('Pick one', 'Advantage and disadvantage cancel out — use one or the other, not both.')] });
      }
      const parsed = parseDiceExpression(dice);
      if (!parsed) {
        return interaction.reply({ ephemeral: pub, embeds: [errorEmbed("Couldn't read that roll", `"${dice}" isn't a dice expression I understand — try something like 2d6+3, d20, or 4d8-1 (max 20 dice, sides 2–100).`)] });
      }
      const mode = advantage ? 'advantage' : disadvantage ? 'disadvantage' : 'normal';
      if (mode !== 'normal' && parsed.sides !== 20) {
        return interaction.reply({ ephemeral: pub, embeds: [errorEmbed('Advantage needs a d20', `Advantage and disadvantage only apply to d20 rolls — "${diceLabel(parsed)}" has no d20 in it.`)] });
      }
      const result = rollDice(parsed, mode);
      const label = diceLabel(parsed);
      let detail;
      if (mode === 'normal') {
        detail = result.rolls.join(', ');
        if (parsed.modifier !== 0) detail += ` ${parsed.modifier > 0 ? '+' : '−'} ${Math.abs(parsed.modifier)}`;
      } else {
        detail = `d20s kept [${result.rolls.join(', ')}], dropped [${result.dropped.join(', ')}]`;
        if (parsed.modifier !== 0) detail += ` ${parsed.modifier > 0 ? '+' : '−'} ${Math.abs(parsed.modifier)}`;
      }
      const modeWord = mode === 'normal' ? '' : ` with ${mode}`;
      return interaction.reply({ ephemeral: pub, embeds: [infoEmbed(`🎲 Rolled ${label}${modeWord}`, `${detail} = **Total: ${result.total}**`)] });
    }

    // -- /dnd check ----------------------------------------------------------
    if (key === 'check') {
      // Checks are shared at the table — always public.
      const pub = false;
      const input = interaction.options.getString('check');
      const advantage = interaction.options.getBoolean('advantage') || false;
      const disadvantage = interaction.options.getBoolean('disadvantage') || false;
      const bonus = interaction.options.getInteger('bonus') ?? 0;
      if (advantage && disadvantage) {
        return interaction.reply({ ephemeral: pub, embeds: [errorEmbed('Pick one', 'Advantage and disadvantage cancel out — use one or the other, not both.')] });
      }
      const parsed = parseCheck(input);
      if (!parsed) {
        return interaction.reply({ ephemeral: pub, embeds: [errorEmbed("Couldn't read that check", `"${input}" isn't an ability (str, dex, con, int, wis, cha) or a skill I know. Skills: ${SKILL_NAMES.map(titleCase).join(', ')}.`)] });
      }
      const sheet = await getCharacter(interaction.guildId, interaction.user.id);
      let modifier = 0;
      let breakdown = '';
      if (sheet) {
        const abilityMod = abilityModifier(sheet[parsed.ability]);
        if (parsed.kind === 'skill') {
          const proficient = (sheet.proficient_skills || '').split(',').includes(parsed.key);
          const prof = proficient ? proficiencyBonus(sheet.level) : 0;
          modifier = abilityMod + prof;
          breakdown = `${formatModifier(abilityMod)} ${ABILITY_NAMES[parsed.ability]}${proficient ? `, ${formatModifier(prof)} proficiency` : ', not proficient'}`;
        } else {
          modifier = abilityMod;
          breakdown = `${formatModifier(abilityMod)} ${ABILITY_NAMES[parsed.ability]}`;
        }
      } else {
        breakdown = 'No character sheet — modifier 0';
      }
      modifier += bonus;
      if (bonus !== 0) breakdown += `, ${formatModifier(bonus)} bonus`;
      const mode = advantage ? 'advantage' : disadvantage ? 'disadvantage' : 'normal';
      const d20a = 1 + Math.floor(Math.random() * 20);
      let d20 = d20a;
      let d20Detail = `${d20a}`;
      if (mode !== 'normal') {
        const d20b = 1 + Math.floor(Math.random() * 20);
        d20 = mode === 'advantage' ? Math.max(d20a, d20b) : Math.min(d20a, d20b);
        d20Detail = `[${d20a}, ${d20b}] kept ${d20}`;
      }
      const total = d20 + modifier;
      const label = parsed.kind === 'skill' ? titleCase(parsed.key) : ABILITY_NAMES[parsed.ability];
      let desc = `d20 (${d20Detail}) ${formatModifier(modifier)} = **${total}**\n${breakdown}`;
      if (d20 === 20) desc += '\n🎉 **Natural 20!**';
      if (d20 === 1) desc += '\n💀 **Natural 1!**';
      return interaction.reply({ ephemeral: pub, embeds: [infoEmbed(`🎲 ${label} check${mode !== 'normal' ? ` (${mode})` : ''}`, desc)] });
    }

    // -- /dnd character ------------------------------------------------------
    if (group === 'character') {
      if (sub === 'create') {
        const existing = await getCharacter(interaction.guildId, interaction.user.id);
        if (existing) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('You already have a character', `**${existing.name}** already has a sheet in this server. Use /dnd character edit to change it, or /dnd character delete first.`)] });
        }
        const name = interaction.options.getString('name');
        const cls = interaction.options.getString('class');
        const level = interaction.options.getInteger('level') ?? 1;
        const race = interaction.options.getString('race');
        const hp = interaction.options.getInteger('hp') ?? 10;
        const ac = interaction.options.getInteger('ac') ?? 10;
        const skillsInput = interaction.options.getString('skills');
        const { skills, error } = parseProficientSkills(skillsInput);
        if (error) return interaction.reply({ ephemeral, embeds: [errorEmbed('Unknown skill', error)] });
        const scores = {};
        for (const a of ABILITIES) scores[a] = interaction.options.getInteger(a) ?? 10;
        const { error: insertError } = await db.queryDetailed(
          'INSERT INTO dnd_characters (guild_id, user_id, name, class, level, race, hp_current, hp_max, ac, `str`, `dex`, `con`, `int`, `wis`, `cha`, proficient_skills) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [interaction.guildId, interaction.user.id, name, cls, level, race, hp, hp, ac, scores.str, scores.dex, scores.con, scores.int, scores.wis, scores.cha, skills.length ? skills.join(',') : null],
        );
        if (insertError) return interaction.reply({ ephemeral, embeds: [errorEmbed('Could not save that character', insertError.sqlMessage || insertError.message)] });
        return interaction.reply({ ephemeral, embeds: [successEmbed('Character created', `🎲 **${name}** — level ${level} ${cls}${race ? ` (${race})` : ''}, ${hp}/${hp} HP, AC ${ac}.`)] });
      }
      if (sub === 'view') {
        const target = interaction.options.getUser('user') || interaction.user;
        const sheet = await getCharacter(interaction.guildId, target.id);
        if (!sheet) {
          const whose = target.id === interaction.user.id ? 'You don\'t' : `${target} doesn't`;
          return interaction.reply({ ephemeral, embeds: [errorEmbed('No character sheet', `${whose} have a character sheet in this server yet. Create one with /dnd character create.`)] });
        }
        return interaction.reply({ ephemeral, embeds: [characterSheetEmbed(sheet)] });
      }
      if (sub === 'edit') {
        const sheet = await getCharacter(interaction.guildId, interaction.user.id);
        if (!sheet) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('No character sheet', 'You don\'t have a character sheet in this server yet. Create one with /dnd character create.')] });
        }
        const sets = [];
        const params = [];
        const push = (col, value) => { if (value !== null && value !== undefined) { sets.push(`\`${col}\` = ?`); params.push(value); } };
        push('name', interaction.options.getString('name'));
        push('class', interaction.options.getString('class'));
        push('level', interaction.options.getInteger('level'));
        push('race', interaction.options.getString('race'));
        const newHpMax = interaction.options.getInteger('hp');
        push('ac', interaction.options.getInteger('ac'));
        for (const a of ABILITIES) push(a, interaction.options.getInteger(a));
        const skillsInput = interaction.options.getString('skills');
        if (skillsInput !== null) {
          const { skills, error } = parseProficientSkills(skillsInput);
          if (error) return interaction.reply({ ephemeral, embeds: [errorEmbed('Unknown skill', error)] });
          sets.push('proficient_skills = ?');
          params.push(skills.length ? skills.join(',') : null);
        }
        if (newHpMax !== null) {
          sets.push('hp_max = ?');
          params.push(newHpMax);
          sets.push('hp_current = LEAST(hp_current, ?)');
          params.push(newHpMax);
        }
        if (!sets.length) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Nothing to change', 'Give at least one field to update.')] });
        }
        const { error: updateError } = await db.queryDetailed(
          `UPDATE dnd_characters SET ${sets.join(', ')} WHERE guild_id = ? AND user_id = ?`,
          [...params, interaction.guildId, interaction.user.id],
        );
        if (updateError) return interaction.reply({ ephemeral, embeds: [errorEmbed('Could not update that character', updateError.sqlMessage || updateError.message)] });
        const updated = await getCharacter(interaction.guildId, interaction.user.id);
        return interaction.reply({ ephemeral, embeds: [successEmbed('Character updated', `🎲 **${updated.name}** — level ${updated.level} ${updated.class}, ${updated.hp_current}/${updated.hp_max} HP, AC ${updated.ac}.`)] });
      }
      // delete
      const sheet = await getCharacter(interaction.guildId, interaction.user.id);
      if (!sheet) {
        return interaction.reply({ ephemeral, embeds: [errorEmbed('No character sheet', 'You don\'t have a character sheet in this server yet — nothing to delete.')] });
      }
      await db.query('DELETE FROM dnd_characters WHERE guild_id = ? AND user_id = ?', [interaction.guildId, interaction.user.id]);
      return interaction.reply({ ephemeral, embeds: [successEmbed('Character deleted', `🎲 **${sheet.name}**'s sheet was deleted from this server.`)] });
    }

    // -- /dnd hp -------------------------------------------------------------
    if (group === 'hp') {
      const target = interaction.options.getUser('user');
      if (target && !isAdmin(interaction)) {
        return interaction.reply({ ephemeral, embeds: [errorEmbed('Admin only', 'Only server admins can change another member\'s HP.')] });
      }
      const targetUser = target || interaction.user;
      const sheet = await getCharacter(interaction.guildId, targetUser.id);
      if (!sheet) {
        const whose = targetUser.id === interaction.user.id ? 'You don\'t' : `${targetUser} doesn't`;
        return interaction.reply({ ephemeral, embeds: [errorEmbed('No character sheet', `${whose} have a character sheet in this server yet. Create one with /dnd character create.`)] });
      }
      let newHp;
      let verb;
      if (sub === 'damage') {
        const amount = interaction.options.getInteger('amount');
        newHp = Math.max(0, sheet.hp_current - amount);
        verb = `took ${amount} damage`;
      } else if (sub === 'heal') {
        const amount = interaction.options.getInteger('amount');
        newHp = Math.min(sheet.hp_max, sheet.hp_current + amount);
        verb = `healed ${amount} HP`;
      } else {
        newHp = Math.max(0, Math.min(sheet.hp_max, interaction.options.getInteger('current')));
        verb = 'HP set';
      }
      await db.query('UPDATE dnd_characters SET hp_current = ? WHERE guild_id = ? AND user_id = ?', [newHp, interaction.guildId, targetUser.id]);
      const hpLine = `${newHp}/${sheet.hp_max} HP`;
      if (newHp === 0 && sub === 'damage') {
        return interaction.reply({ ephemeral, embeds: [infoEmbed('💀 Down!', `**${sheet.name}** ${verb} — **${hpLine}**. They're unconscious!`)] });
      }
      return interaction.reply({ ephemeral, embeds: [successEmbed('Hit points', `❤️ **${sheet.name}** ${verb} — **${hpLine}**.`)] });
    }

    // -- /dnd initiative -----------------------------------------------------
    if (group === 'initiative') {
      if (sub === 'list') {
        // The whole table needs to see the order — always public.
        const pub = false;
        const rows = await db.query(
          'SELECT user_id, name, initiative, modifier FROM dnd_initiative WHERE guild_id = ? AND channel_id = ? ORDER BY initiative DESC, user_id ASC',
          [interaction.guildId, interaction.channelId],
        ) || [];
        if (!rows.length) {
          return interaction.reply({ ephemeral: pub, embeds: [infoEmbed('⚔️ Initiative order', 'Nobody is in the initiative order for this channel yet. Join with /dnd initiative add.')] });
        }
        const lines = rows.map((r, i) => `${i + 1}. <@${r.user_id}> (${r.name}) — **${r.initiative}** (${formatModifier(r.modifier)})`);
        return interaction.reply({ ephemeral: pub, embeds: [infoEmbed('⚔️ Initiative order', lines.join('\n'))] });
      }
      if (sub === 'clear') {
        if (!isAdmin(interaction)) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Admin only', 'Only server admins can clear the initiative order.')] });
        }
        const { rows } = await db.queryDetailed('DELETE FROM dnd_initiative WHERE guild_id = ? AND channel_id = ?', [interaction.guildId, interaction.channelId]);
        const removed = rows?.affectedRows ?? 0;
        return interaction.reply({ ephemeral, embeds: [successEmbed('Initiative cleared', `⚔️ Removed ${removed} ${removed === 1 ? 'entry' : 'entries'} from the initiative order in this channel.`)] });
      }
      if (sub === 'remove') {
        const target = interaction.options.getUser('user');
        if (target && !isAdmin(interaction)) {
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Admin only', 'Only server admins can remove another member from the initiative order.')] });
        }
        const targetUser = target || interaction.user;
        const { rows } = await db.queryDetailed('DELETE FROM dnd_initiative WHERE guild_id = ? AND channel_id = ? AND user_id = ?', [interaction.guildId, interaction.channelId, targetUser.id]);
        if (!rows?.affectedRows) {
          const whose = targetUser.id === interaction.user.id ? 'You aren\'t' : `${targetUser} isn't`;
          return interaction.reply({ ephemeral, embeds: [errorEmbed('Not in the order', `${whose} in the initiative order for this channel.`)] });
        }
        return interaction.reply({ ephemeral, embeds: [successEmbed('Removed from initiative', `⚔️ ${targetUser} left the initiative order in this channel.`)] });
      }
      // add
      const target = interaction.options.getUser('user');
      if (target && !isAdmin(interaction)) {
        return interaction.reply({ ephemeral, embeds: [errorEmbed('Admin only', 'Only server admins can add another member to the initiative order.')] });
      }
      const targetUser = target || interaction.user;
      const sheet = await getCharacter(interaction.guildId, targetUser.id);
      const defaultMod = sheet ? abilityModifier(sheet.dex) : 0;
      const modifier = interaction.options.getInteger('modifier') ?? defaultMod;
      const value = interaction.options.getInteger('value');
      let initiative;
      let rolled = null;
      if (value !== null && value !== undefined) {
        initiative = value;
      } else {
        rolled = 1 + Math.floor(Math.random() * 20);
        initiative = rolled + modifier;
      }
      const name = await displayNameFor(interaction, targetUser);
      await db.query(
        'INSERT INTO dnd_initiative (guild_id, channel_id, user_id, name, initiative, modifier) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name = VALUES(name), initiative = VALUES(initiative), modifier = VALUES(modifier)',
        [interaction.guildId, interaction.channelId, targetUser.id, name, initiative, modifier],
      );
      const detail = rolled !== null
        ? `d20 (${rolled}) ${formatModifier(modifier)} = **${initiative}**`
        : `entered **${initiative}** (${formatModifier(modifier)})`;
      return interaction.reply({ ephemeral, embeds: [successEmbed('Initiative', `⚔️ **${name}** joins the order — ${detail}.`)] });
    }

    // -- /dnd spell ----------------------------------------------------------
    if (key === 'spell') {
      // Reference info the table shares — always public.
      const pub = false;
      const name = interaction.options.getString('name');
      const { spell, error } = await lookupSpell(name);
      if (error === 'not_found') {
        return interaction.reply({ ephemeral: pub, embeds: [errorEmbed("Couldn't find that spell", `No D&D 5e spell matches "${name}". Check the spelling and try again.`)] });
      }
      if (error === 'unavailable') {
        return interaction.reply({ ephemeral: pub, embeds: [errorEmbed('Spell lookup is unavailable right now', 'The D&D 5e SRD API could not be reached. Try again in a bit.')] });
      }
      return interaction.reply({ ephemeral: pub, embeds: [spellEmbed(spell)] });
    }

    return interaction.reply({ ephemeral, embeds: [errorEmbed('Unknown subcommand', 'That subcommand does not exist.')] });
  },
};
