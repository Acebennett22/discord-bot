# Oracle Raven — top.gg slash command import

Generated from the deployed command definitions (`buildConsolidated()` in `src/handlers/consolidate.js`) at bot version 3.2.6. Regenerate after any command change — do not hand-edit.

## Import (JSON)

`docs/topgg-commands.json` is the exact application-command JSON array registered with Discord. top.gg's v1 API accepts that same array:

```bash
curl -X PUT https://top.gg/api/v1/projects/@me/commands \
  -H "Authorization: Bearer $TOPGG_TOKEN" \
  -H "Content-Type: application/json" \
  --data @docs/topgg-commands.json
```

The token comes from the bot's top.gg dashboard (Integrations & API). This replaces the command list shown on the listing page; an empty array clears it.

Usage notation: `<required>` and `[optional]` arguments.

## /serverbackup

Admin only: back up and restore this server's roles, channels, and bot settings.

| Name | Description | Usage |
| --- | --- | --- |
| serverbackup create | Snapshot roles, channels, and bot settings to a backup file. | `/serverbackup create [name]` |
| serverbackup list | List server backups. | `/serverbackup list` |
| serverbackup restore | Restore a backup (asks for confirmation first). | `/serverbackup restore <id> [replace]` |
| serverbackup delete | Delete a backup. | `/serverbackup delete <id>` |

## /botidentity

Admin only: give the bot its own nickname in this server.

| Name | Description | Usage |
| --- | --- | --- |
| botidentity set-name | Set the nickname the bot uses in this server (other servers unaffected). | `/botidentity set-name <name>` |
| botidentity show | Show the nickname and avatar picture the bot uses in this server. | `/botidentity show` |
| botidentity reset | Clear the nickname back to the bot's global name (the picture is untouched). | `/botidentity reset` |

## /changelog-refresh

Post the changelog to the changelog channel: current version, one version, or all history.

| Name | Description | Usage |
| --- | --- | --- |
| changelog-refresh | Post the changelog to the changelog channel: current version, one version, or all history. | `/changelog-refresh [version] [all]` |

## /dnd

Dungeons & Dragons tools for the table.

| Name | Description | Usage |
| --- | --- | --- |
| dnd roll | Roll dice, e.g. 2d6+3 or d20 — with advantage/disadvantage on d20 rolls. | `/dnd roll <dice> [advantage] [disadvantage]` |
| dnd check | Roll an ability or skill check, using your character sheet if you have one. | `/dnd check <check> [advantage] [disadvantage] [bonus]` |
| dnd character create | Create your character sheet. | `/dnd character create <name> <class> [level] [race] [hp] [ac] [str] [dex] [con] [int] [wis] [cha] [skills]` |
| dnd character view | View a character sheet. | `/dnd character view [user]` |
| dnd character edit | Change your character sheet (only the fields you give). | `/dnd character edit [name] [class] [level] [race] [hp] [ac] [str] [dex] [con] [int] [wis] [cha] [skills]` |
| dnd character delete | Delete your character sheet. | `/dnd character delete` |
| dnd hp damage | Take damage. | `/dnd hp damage <amount> [user]` |
| dnd hp heal | Heal hit points. | `/dnd hp heal <amount> [user]` |
| dnd hp set | Set current hit points directly. | `/dnd hp set <current> [user]` |
| dnd initiative add | Join the initiative order (rolls d20 + modifier, or use a known value). | `/dnd initiative add [value] [modifier] [user]` |
| dnd initiative list | Show the initiative order for this channel. | `/dnd initiative list` |
| dnd initiative remove | Leave the initiative order. | `/dnd initiative remove [user]` |
| dnd initiative clear | Admin only: clear the whole initiative order for this channel. | `/dnd initiative clear` |
| dnd spell | Look up a D&D 5e spell from the SRD. | `/dnd spell <name>` |

## /giveaway

Create, end, reroll, or list giveaways.

| Name | Description | Usage |
| --- | --- | --- |
| giveaway start | Start a giveaway. | `/giveaway start <prize> <duration> [winners] [required_role] [min_days] [min_level] [bonus_role] [bonus_entries] [channel]` |
| giveaway end | End a giveaway early and pick winner(s). | `/giveaway end <id>` |
| giveaway reroll | Pick new winner(s) for an ended giveaway. | `/giveaway reroll <id>` |
| giveaway list | List active giveaways in this server. | `/giveaway list` |

## /mediathreads

Admin only: manage auto-thread media channels.

| Name | Description | Usage |
| --- | --- | --- |
| mediathreads add | Add a channel where media posts get auto-threads. | `/mediathreads add <channel>` |
| mediathreads remove | Remove a channel from auto-threads. | `/mediathreads remove <channel>` |
| mediathreads list | List the media auto-thread channels. | `/mediathreads list` |

## /norse

Norse lore, runes, gods and verses.

| Name | Description | Usage |
| --- | --- | --- |
| norse lore | Look up a god, realm or creature | `/norse lore [name]` |
| norse god | A god of the Æsir or Vanir | `/norse god [name]` |
| norse realm | One of the Nine Realms | `/norse realm [name]` |
| norse rune | An Elder Futhark rune | `/norse rune [name]` |
| norse cast | Cast three runes — past, present, future | `/norse cast` |
| norse verse | A verse from the Hávamál | `/norse verse` |
| norse daily | Today's Hávamál verse (same for everyone) | `/norse daily` |
| norse quiz | Test your Norse knowledge | `/norse quiz` |
| norse dailysetup | Auto-post the daily verse (admin) | `/norse dailysetup [channel]` |
| norse blots | Upcoming blot / pagan holidays | `/norse blots` |
| norse kenning | A random kenning | `/norse kenning` |
| norse name | Generate a Norse name with its meaning | `/norse name` |
| norse whichgod | Which god are you? | `/norse whichgod` |
| norse yggdrasil | The Nine Realms on the World Tree | `/norse yggdrasil` |
| norse saga | A saga summary | `/norse saga [name]` |
| norse runeday | Rune of the day | `/norse runeday` |
| norse ragnarok | Simulate Ragnarök with mentioned players | `/norse ragnarok [players]` |

## /poll-edit

Change a poll's question and/or option texts (votes are kept).

| Name | Description | Usage |
| --- | --- | --- |
| poll-edit | Change a poll's question and/or option texts (votes are kept). | `/poll-edit <message> [question] [option1] [option2] [option3] [option4] [option5]` |

## /poll-refresh

Re-render a poll message from the database (fixes a stale display).

| Name | Description | Usage |
| --- | --- | --- |
| poll-refresh | Re-render a poll message from the database (fixes a stale display). | `/poll-refresh <message>` |

## /Bookmark message

Message context-menu command (right-click / long-press a message → Apps).

| Name | Description | Usage |
| --- | --- | --- |
| Bookmark message | Message context-menu command | Right-click a message → Apps → Bookmark message |

## /Translate message

Message context-menu command (right-click / long-press a message → Apps).

| Name | Description | Usage |
| --- | --- | --- |
| Translate message | Message context-menu command | Right-click a message → Apps → Translate message |

## /ai

Ask the AI and manage AI chat settings.

| Name | Description | Usage |
| --- | --- | --- |
| ai ask | Ask the AI a question. | `/ai ask <question>` |
| ai setup | Admin only: set up the AI chat channel. | `/ai setup [channel] [enabled]` |

## /application

Manage server applications and submissions.

| Name | Description | Usage |
| --- | --- | --- |
| application apply | Apply to join something — pick an open application form. | `/application apply` |
| application accept | Staff: accept an application by ID. | `/application accept <application_id> [note]` |
| application close | Admin only: close an application form. | `/application close <form_id>` |
| application create | Admin only: create an application form (name, description, up to 5 questions). | `/application create <review_channel> [role_to_grant]` |
| application deny | Staff: deny an application by ID. | `/application deny <application_id> [reason]` |
| application list | Staff: list application forms and their pending counts. | `/application list` |
| application open | Admin only: open an application form. | `/application open <form_id>` |
| application status | See the status of your own applications. | `/application status` |
| application view | Staff: view one full application. | `/application view <application_id>` |

## /automod

Configure automatic moderation and filters.

| Name | Description | Usage |
| --- | --- | --- |
| automod view | Admin only: view the current Automod settings for this server. | `/automod view` |
| automod antispam | Admin only: configure duplicate, caps, mention, and link spam detection. | `/automod antispam [duplicate] [duplicate_max] [caps] [caps_min_length] [caps_percent] [mentions] [mention_max] [link_max] [action]` |
| automod exempt add-role | Exempt a role | `/automod exempt add-role <role>` |
| automod exempt remove-role | Remove a role exemption | `/automod exempt remove-role <role>` |
| automod exempt add-channel | Exempt a channel | `/automod exempt add-channel <channel>` |
| automod exempt remove-channel | Remove a channel exemption | `/automod exempt remove-channel <channel>` |
| automod exempt list | List all exemptions | `/automod exempt list` |
| automod words add | Add a banned word | `/automod words add <word>` |
| automod words remove | Remove a banned word | `/automod words remove <word>` |
| automod words list | List all banned words | `/automod words list` |
| automod content-filter add | Add a blocked word or domain | `/automod content-filter add <type> <value> [action] [severity]` |
| automod content-filter remove | Remove a blocked word or domain | `/automod content-filter remove <type> <value>` |
| automod content-filter list | List all content-filter rules | `/automod content-filter list` |
| automod setup | Admin only: configure Automod (spam limits, action, link/invite blocking, log channel). | `/automod setup [enabled] [spam_max] [spam_window] [spam_action] [timeout_minutes] [block_links] [block_invites] [log_channel]` |
| automod newmemberlinks-setup | Admin only: block new members from posting links for their first days. | `/automod newmemberlinks-setup [enabled] [days]` |

## /birthday

Set birthdays and birthday announcements.

| Name | Description | Usage |
| --- | --- | --- |
| birthday set | Set your birthday (year is optional). | `/birthday set <month> <day> [year]` |
| birthday remove | Remove your birthday from this server. | `/birthday remove [user]` |
| birthday add | Admin only: set a birthday for another member. | `/birthday add <user> <month> <day> [year]` |
| birthday list | See upcoming birthdays in this server. | `/birthday list` |
| birthday today | See whose birthday it is today in this server. | `/birthday today` |
| birthday next | See the next upcoming birthday in this server. | `/birthday next` |
| birthday role set | Set the birthday role. | `/birthday role set <role>` |
| birthday role remove | Remove the birthday role (announcements still work). | `/birthday role remove` |
| birthday setup | Admin only: set the birthday announcement channel and hour. | `/birthday setup <channel> [hour]` |

## /bitchy

Sassy comebacks — shade, reads, clapbacks.

| Name | Description | Usage |
| --- | --- | --- |
| bitchy bye | Dismiss someone with style. | `/bitchy bye [user]` |
| bitchy clapback | Fire a clapback. | `/bitchy clapback [user]` |
| bitchy read | Read someone for filth (playfully). | `/bitchy read <user>` |
| bitchy shade | Throw some shade. | `/bitchy shade <user>` |
| bitchy sideeye | Give someone the side-eye. | `/bitchy sideeye <user>` |

## /casino

Casino games — slots, blackjack, roulette and more.

| Name | Description | Usage |
| --- | --- | --- |
| casino blackjack | Casino: play blackjack vs the dealer. Blackjack pays 3:2, win pays x2, push returns your bet. | `/casino blackjack <bet>` |
| casino gamble-coinflip | Casino: bet on a coin flip — win pays x2. | `/casino gamble-coinflip <bet> <choice>` |
| casino gamble-dice | Casino: guess the die roll (1-6) — exact guess pays x5. | `/casino gamble-dice <bet> <guess>` |
| casino heist | Start a group heist — crew up, beat the odds, split the payout. | `/casino heist <bet>` |
| casino roulette | Casino: bet on red/black (x2), green 0 (x14), or an exact number (x35). | `/casino roulette <bet> <choice>` |
| casino slots | Casino: spin the 3-reel slot machine. Three of a kind wins big! | `/casino slots <bet>` |

## /counting

Counting game and bump settings.

| Name | Description | Usage |
| --- | --- | --- |
| counting bump | Show the bump timer, or record a manual bump. | `/counting bump [record]` |
| counting leaderboard | Top counters in this server, plus the current and highest count. | `/counting leaderboard` |
| counting reset | Admin only: reset the counting game back to 0. | `/counting reset` |
| counting bump-setup | Admin only: set the channel for bump reminders. | `/counting bump-setup <channel>` |
| counting setup | Admin only: set the counting channel. | `/counting setup <channel>` |

## /custom

Create custom auto-response commands.

| Name | Description | Usage |
| --- | --- | --- |
| custom add | Admin only: add a custom trigger-word command. | `/custom add <trigger> <response>` |
| custom list | Admin/staff only: list this server's custom commands. | `/custom list` |
| custom remove | Admin only: remove a custom trigger-word command. | `/custom remove <trigger>` |

## /economy

Money, jobs, shop, and trading.

| Name | Description | Usage |
| --- | --- | --- |
| economy balance | Check your coin balance (wallet + bank). | `/economy balance [user]` |
| economy buy | Buy an item from the server shop (wallet balance). | `/economy buy <item> [quantity]` |
| economy daily | Claim your daily coins (once every 24 hours). | `/economy daily` |
| economy deposit | Move coins from your wallet into the bank. | `/economy deposit [amount]` |
| economy leaderboard | Top 10 richest members in this server (wallet + bank). | `/economy leaderboard` |
| economy inventory | Show your items (or another member's). | `/economy inventory [user]` |
| economy job set | Choose a job you have already unlocked. | `/economy job set <job>` |
| economy job buy | Unlock a job with coins (needs the level requirement). | `/economy job buy <job>` |
| economy jobs | List this server's work jobs — payouts, unlock cost, and level requirement. | `/economy jobs` |
| economy lottery buy | Buy this week's lottery ticket (one per user per week). | `/economy lottery buy [n1] [n2] [n3]` |
| economy lottery status | Show the jackpot, your ticket this week, and time until the draw. | `/economy lottery status` |
| economy lottery winners | Show the results of the last lottery draw. | `/economy lottery winners` |
| economy open-crate | Open one crate from your inventory and reveal the loot. | `/economy open-crate <item>` |
| economy pay | Pay coins to another member. | `/economy pay <user> <amount>` |
| economy quest list | Show today's quests and your progress. | `/economy quest list` |
| economy quest claim | Claim a completed quest (or all completed quests). | `/economy quest claim [quest]` |
| economy rob | Try to steal coins from another member's wallet (35% success). | `/economy rob <user>` |
| economy roleshop list | Show the roles for sale. | `/economy roleshop list` |
| economy roleshop buy | Buy a role from the shop. | `/economy roleshop buy <role>` |
| economy roleshop add | Admin only: put a role up for sale. | `/economy roleshop add <role> <price>` |
| economy roleshop remove | Admin only: take a role off sale. | `/economy roleshop remove <role>` |
| economy sell | Sell items from your inventory back for coins. | `/economy sell <item> [quantity]` |
| economy shop-add | Admin only: add an item to the server shop. | `/economy shop-add <name> <price> [description] [role] [type] [emoji] [sell_price] [crate_contents]` |
| economy shop | Browse the server shop — or buy an item by ID. | `/economy shop [buy]` |
| economy streak-leaderboard | Top 10 daily streaks in this server. | `/economy streak-leaderboard` |
| economy streak | Show a daily streak (current + best + next milestone). | `/economy streak [user]` |
| economy trade-cancel | Cancel one of your open trades. | `/economy trade-cancel [trade_id]` |
| economy trade | Propose an item/coin trade with another member. | `/economy trade <user> [give_coins] [give_item] [give_qty] [get_coins] [get_item] [get_qty]` |
| economy use | Use a consumable item from your inventory. | `/economy use <item>` |
| economy withdraw | Move coins from the bank into your wallet. | `/economy withdraw [amount]` |
| economy work | Work a shift and earn coins (once per hour). | `/economy work` |

## /emoji

Manage server emoji.

| Name | Description | Usage |
| --- | --- | --- |
| emoji add | Admin only: upload a custom emoji to this server. | `/emoji add <name> [image] [image_url]` |
| emoji list | Show this server's custom emoji. | `/emoji list` |
| emoji remove | Admin only: remove a custom emoji from this server. | `/emoji remove <name>` |
| emoji steal | Add a custom emoji from another server (or an image URL) to this server. | `/emoji steal <emoji> [name]` |

## /evil

Villainous fun — curses, hexes, plots, minions.

| Name | Description | Usage |
| --- | --- | --- |
| evil curse | Lay a petty curse on someone. | `/evil curse <user>` |
| evil hex | Hex someone with minor misfortune. | `/evil hex <user>` |
| evil laugh | Unleash your evil laugh. | `/evil laugh` |
| evil minion | Assign a minion task. | `/evil minion <user>` |
| evil plot | Reveal a diabolical scheme. | `/evil plot` |
| evil sacrifice | Make a dark offering (harmless, mostly). | `/evil sacrifice` |

## /facts

History, space, animals, and fun facts.

| Name | Description | Usage |
| --- | --- | --- |
| facts cat | Random cat picture. | `/facts cat` |
| facts dog | Random dog picture. | `/facts dog` |
| facts drag | Random RuPaul's Drag Race queen. | `/facts drag` |
| facts fact | Random fun fact. | `/facts fact` |
| facts history | On this day in history. | `/facts history [month] [day]` |
| facts inspace | Who is in space right now? | `/facts inspace` |
| facts iss | Current position of the International Space Station. | `/facts iss` |

## /faq

Frequently asked questions and answers.

| Name | Description | Usage |
| --- | --- | --- |
| faq add | Admin only: add an FAQ auto-response. | `/faq add <trigger> <response> [match_type]` |
| faq list | Admin/staff only: list this server's FAQ auto-responses. | `/faq list` |
| faq remove | Admin only: remove an FAQ auto-response. | `/faq remove <trigger>` |

## /fun

Fun commands, games, and social actions.

| Name | Description | Usage |
| --- | --- | --- |
| fun 8ball | Ask the magic 8-ball a question. | `/fun 8ball <question>` |
| fun coinflip | Flip a coin. | `/fun coinflip` |
| fun confess | Submit an anonymous confession. | `/fun confess` |
| fun dice | Roll dice. | `/fun dice [sides] [count]` |
| fun hug | Give someone a hug. | `/fun hug <user> [message]` |
| fun interact | GIF interaction with a member (pat, poke, dance, ...). | `/fun interact <action> <user>` |
| fun kiss | Give someone a kiss. | `/fun kiss <user> [message]` |
| fun nickname | Give a member a random funny nickname. | `/fun nickname <user> [apply]` |
| fun pickup | Use a pickup line on a member. | `/fun pickup <user>` |
| fun quote-leaderboard | Most-quoted users in this server (top 10 by quote count). | `/fun quote-leaderboard` |
| fun quote-random | Post a random saved quote from this server. | `/fun quote-random` |
| fun quote | Save a message as a quote and repost it as a fancy embed. | `/fun quote <message>` |
| fun quotes | List recent quotes (or one user's quotes). | `/fun quotes [user]` |
| fun roast | Roast a member (all in good fun). | `/fun roast <user>` |
| fun rps | Play rock, paper, scissors against the bot. | `/fun rps <choice>` |
| fun ship | Check the compatibility between two members. | `/fun ship <user> [user2]` |
| fun slap | Slap someone (playfully). | `/fun slap <user> [message]` |
| fun trivia-daily play | Answer today's daily trivia question. | `/fun trivia-daily play` |
| fun trivia-daily setup | Admin: set the daily trivia channel and posting hour. | `/fun trivia-daily setup <channel> [hour]` |
| fun trivia-leaderboard | Top daily-trivia players in this server. | `/fun trivia-leaderboard` |
| fun trivia | Answer a random trivia question. | `/fun trivia` |
| fun truthordare | Get a truth or dare prompt. | `/fun truthordare [type] [user]` |
| fun wordle-leaderboard | Top Wordle players in this server (best streaks and wins). | `/fun wordle-leaderboard` |
| fun wordle | Play today's Wordle — one word per server per day, 6 guesses. | `/fun wordle` |
| fun confess-setup | Admin only: set up anonymous confessions for this server. | `/fun confess-setup <channel> [approval] [enabled]` |

## /games

Party games — Hangry Games, guessing, sentences.

| Name | Description | Usage |
| --- | --- | --- |
| games catfight | Deathbattle between two members. | `/games catfight <user> [user2]` |
| games hangry-leaderboard | Hangry Games win leaderboard. | `/games hangry-leaderboard` |
| games hangrygames | Simulate a battle royale for the last burger. | `/games hangrygames [players] [prize]` |
| games guess-setup | Start Guess The Number in a channel. | `/games guess-setup <channel> [min] [max]` |
| games sentence-setup | Start Make A Sentence in a channel. | `/games sentence-setup <channel> [output]` |

## /gameserver

Check game server status and manage servers.

| Name | Description | Usage |
| --- | --- | --- |
| gameserver add | Admin only: track a game server (provider, host, port). | `/gameserver add <name> <provider> <host> [port] [notify_channel]` |
| gameserver list | List all tracked game servers and their providers. | `/gameserver list` |
| gameserver remove | Admin only: stop tracking a game server. | `/gameserver remove <name>` |
| gameserver status | Live status for a game server, or all tracked servers. | `/gameserver status [game]` |
| gameserver mcstatus-setup | Admin only: post a live Minecraft status widget in a channel. | `/gameserver mcstatus-setup <server> <channel>` |

## /invite

Invite tracking, rewards, and leaderboards.

| Name | Description | Usage |
| --- | --- | --- |
| invite stats | Show invite stats for yourself or another member. | `/invite stats [user]` |
| invite info | Details on one invite code. | `/invite info <code>` |
| invite reset | Admin only: reset invite stats for a user (or everyone). | `/invite reset <confirm> [user]` |
| invite leaderboard | Top 10 inviters in this server. | `/invite leaderboard` |
| invite reward add | Admin: add an invite milestone reward. | `/invite reward add <invites> <type> [role] [coins]` |
| invite reward list | List invite milestone rewards. | `/invite reward list` |
| invite reward remove | Admin: remove an invite milestone. | `/invite reward remove <invites>` |
| invite role add | Map an invite code to a role. | `/invite role add <code> <role>` |
| invite role list | List all invite-code → role rules. | `/invite role list` |
| invite role remove | Remove a rule. | `/invite role remove <code>` |
| invite myrewards | See your invite progress and the next milestone reward. | `/invite myrewards` |

## /kinky

Playful adult interactions (NSFW channels, consent first).

| Name | Description | Usage |
| --- | --- | --- |
| kinky autodelete | Auto-delete /kinky replies after N minutes (0 = never). Admin only. | `/kinky autodelete [minutes]` |
| kinky bite | Bite and mark (NSFW channel). | `/kinky bite <user>` |
| kinky deepkiss | A deep, breathless kiss (NSFW channel). | `/kinky deepkiss <user>` |
| kinky lapdance | Give a lap dance (NSFW channel). | `/kinky lapdance [user]` |
| kinky optout | Opt out of (or back into) being targeted by /kinky commands. | `/kinky optout <action>` |
| kinky spank | Playfully spank a consenting adult (NSFW channel). | `/kinky spank <user>` |
| kinky striptease | Put on a striptease (NSFW channel). | `/kinky striptease [user]` |
| kinky tease | Tease someone mercilessly (NSFW channel). | `/kinky tease <user>` |
| kinky tie | Tie up a consenting adult (NSFW channel). | `/kinky tie <user>` |
| kinky whip | Crack the whip (NSFW channel). | `/kinky whip <user>` |

## /level

Levels, XP, ranks, and prestige.

| Name | Description | Usage |
| --- | --- | --- |
| level leaderboard | Top 10 members by XP or voice time in this server. | `/level leaderboard [sort]` |
| level rewards | List your next level-up role rewards and how close you are. | `/level rewards` |
| level channel set | Admin: set the level-up announcement channel. | `/level channel set <channel>` |
| level channel clear | Admin: stop posting level-up role announcements. | `/level channel clear` |
| level channel view | Show the current level-up announcement channel. | `/level channel view` |
| level prestige-leaderboard | Show the top prestige users in this server. | `/level prestige-leaderboard` |
| level prestige | Reset to level 1 at the max level to gain +1 prestige (permanent +10% XP). | `/level prestige` |
| level rank | Show your level, XP, and rank in this server. | `/level rank [user]` |
| level voicelb | Top 10 users by total voice time in this server. | `/level voicelb` |
| level voicetime | Show voice time and voice XP earned. | `/level voicetime [user]` |
| level voicexp | Show voice time and voice XP earned. | `/level voicexp [user]` |
| level xpboost start | Admin only: start an XP boost. | `/level xpboost start <multiplier> <duration>` |
| level xpboost stop | Admin only: stop the active XP boost. | `/level xpboost stop` |
| level xpboost status | Show whether an XP boost is active. | `/level xpboost status` |
| level xpshop-add | Admin only: add a role to THIS server's XP shop. | `/level xpshop-add <role> <xp_price>` |
| level xpshop-remove | Admin only: remove a role from THIS server's XP shop. | `/level xpshop-remove <role>` |
| level xpshop list | Show this server's XP shop. | `/level xpshop list` |
| level xpshop buy | Buy a role with your XP. | `/level xpshop buy <role>` |
| level set | Admin only: set a user's level or XP. | `/level set <user> [level] [xp]` |

## /love

Marriage, reputation, and fun profiles.

| Name | Description | Usage |
| --- | --- | --- |
| love marry propose | Propose to a member | `/love marry propose <user>` |
| love marry accept | Accept a pending proposal | `/love marry accept` |
| love marry decline | Decline a pending proposal | `/love marry decline` |
| love marry divorce | End your marriage | `/love marry divorce` |
| love marry status | See who someone is married to | `/love marry status [user]` |
| love marry list | List marriages in this server | `/love marry list` |
| love profile | Fun profile: marriage, rep, game wins, badges. | `/love profile [user]` |
| love reputation give | Give +1 rep (once per day) | `/love reputation give <user>` |
| love reputation view | View rep | `/love reputation view [user]` |
| love reputation leaderboard | Top reputation | `/love reputation leaderboard` |

## /mod

Moderation tools for staff.

| Name | Description | Usage |
| --- | --- | --- |
| mod ban | Ban a member from the server. | `/mod ban <user> [reason] [delete_days]` |
| mod clear | Delete a number of recent messages from this channel. | `/mod clear <amount>` |
| mod editsnipe | Staff: show the last edited message in a channel (before/after). | `/mod editsnipe [channel]` |
| mod kick | Kick a member from the server. | `/mod kick <user> [reason]` |
| mod lockdown lock | Lock a channel so @everyone cannot send messages. | `/mod lockdown lock [channel] [reason]` |
| mod lockdown release | Unlock a locked channel and restore its previous permissions. | `/mod lockdown release [channel]` |
| mod lockdown status | List channels currently locked by /mod lockdown. | `/mod lockdown status` |
| mod logging setup | Set the log channel and which events to log | `/mod logging setup <channel> [joins] [leaves] [bans] [kicks] [timeouts] [roles]` |
| mod logging status | Show the current logging settings | `/mod logging status` |
| mod purge | Delete recent messages in this channel (optionally from one user or matching text). | `/mod purge <amount> [user] [contains]` |
| mod report submit | Report a user to the moderators. | `/mod report submit <user> <reason> [evidence]` |
| mod report list | Mod only: list open reports in this server. | `/mod report list` |
| mod safety-status | Admin only: show the server's protection state — what's on, what's off, recent actions. | `/mod safety-status` |
| mod slowmode-schedule-remove | Admin: remove a channel slowmode schedule. | `/mod slowmode-schedule-remove <channel>` |
| mod slowmode-schedule | Admin: set a day/night slowmode schedule for a channel. | `/mod slowmode-schedule <channel> <day_seconds> <night_seconds> [night_start] [night_end]` |
| mod slowmode set | Set slowmode right now. | `/mod slowmode set <seconds> [channel]` |
| mod slowmode list | List slowmode schedules in this server. | `/mod slowmode list` |
| mod snipe | Staff: show the last deleted message in a channel. | `/mod snipe [channel]` |
| mod tempban-cancel | Cancel a tempban early and unban the user. | `/mod tempban-cancel <user>` |
| mod tempban-list | List active tempbans in this server. | `/mod tempban-list` |
| mod tempban | Temporarily ban a member — they are auto-unbanned when the duration ends. | `/mod tempban <user> <duration> [reason] [delete_days]` |
| mod threadarchive set | Set the auto-archive duration. | `/mod threadarchive set <minutes> [channel]` |
| mod threadarchive list | Show the default duration and per-channel overrides. | `/mod threadarchive list` |
| mod timeout | Timeout (mute) a member for a number of minutes. | `/mod timeout <user> <minutes> [reason]` |
| mod unban | Unban a user by their Discord user ID. | `/mod unban <user_id> [reason]` |
| mod warn add | Add a warning to a member. | `/mod warn add <user> <reason>` |
| mod warn list | List a member's warnings. | `/mod warn list <user>` |
| mod afkvoice-setup | Admin: set up automatic AFK voice kicks for idle members. | `/mod afkvoice-setup <enabled> [minutes] [afk_channel] [exempt_role]` |
| mod ghostping-setup | Admin only: set up anti-ghost-ping callouts. | `/mod ghostping-setup [enabled] [channel]` |
| mod log-setup | Admin only: set the channel for deleted/edited message logs. | `/mod log-setup [channel]` |

## /modmail

Modmail setup and ticket management.

| Name | Description | Usage |
| --- | --- | --- |
| modmail block | Staff: block a user from using modmail in this server. | `/modmail block <user> [reason]` |
| modmail close | Staff: close this modmail thread. | `/modmail close [reason]` |
| modmail setup | Admin only: set up modmail. | `/modmail setup [category] [enabled]` |

## /music

Play music and manage the queue.

| Name | Description | Usage |
| --- | --- | --- |
| music 247 enable | Turn 24/7 mode on for a voice channel. | `/music 247 enable <channel>` |
| music 247 disable | Turn 24/7 mode off. The bot will leave the channel. | `/music 247 disable` |
| music 247 status | Show whether 24/7 mode is on and where the bot is sitting. | `/music 247 status` |
| music dj | Admin only: show the current DJ mode settings. | `/music dj` |
| music filter | Apply an audio filter to the music (restarts the current track with the filter). | `/music filter <name>` |
| music join | Join your voice channel without playing anything. | `/music join` |
| music lyrics | Show lyrics for the song playing now, or a song you name. | `/music lyrics [song]` |
| music nowplaying | Show what is playing now, with progress and queue info. | `/music nowplaying` |
| music pause | Pause the current song. | `/music pause` |
| music play | Play a song (YouTube search/URL, or a Spotify track link). | `/music play <query>` |
| music playlist save | Save the current queue as a named playlist. | `/music playlist save <name>` |
| music playlist load | Queue a saved playlist. | `/music playlist load <name>` |
| music playlist list | List your saved playlists. | `/music playlist list [user]` |
| music playlist delete | Delete one of your playlists. | `/music playlist delete <name>` |
| music playlist rename | Rename one of your playlists. | `/music playlist rename <old> <new>` |
| music queue-clear | Clear all upcoming songs from the queue (current song keeps playing). | `/music queue-clear` |
| music queue | Show the current music queue. | `/music queue` |
| music resume | Resume the paused song. | `/music resume` |
| music skip | Skip the current song. | `/music skip` |
| music stop | Stop playback, clear the queue, and leave voice. | `/music stop` |
| music dj-setup | Admin only: set the DJ role and turn DJ mode on or off. | `/music dj-setup [role] [enabled] [only_skip]` |

## /owner

Bot owner controls.

| Name | Description | Usage |
| --- | --- | --- |
| owner backup | Owner only: run a database backup right now. | `/owner backup` |
| owner blacklist-add | Owner only: blacklist a server (bot leaves + refuses) or a user (no responses). | `/owner blacklist-add <type> <id> [reason]` |
| owner blacklist-list | Owner only: list blacklisted servers and users. | `/owner blacklist-list` |
| owner blacklist-remove | Owner only: remove a server or user from the blacklist. | `/owner blacklist-remove <type> <id>` |
| owner eval | Owner only: evaluate a JavaScript snippet. DANGEROUS — owner only for a reason. | `/owner eval <code>` |
| owner leave-server | Owner only: make the bot leave a server by ID. | `/owner leave-server <guild_id>` |
| owner presence set | Set a custom activity now (holds until the next rotation or /owner presence reset) | `/owner presence set <text> [type]` |
| owner presence reset | Clear the override and go back to rotating templates | `/owner presence reset` |
| owner presence list | Show the rotation templates with live-filled values | `/owner presence list` |
| owner purge-guild | Owner only: permanently purge all stored data for a server ID. | `/owner purge-guild <guild_id> <confirm>` |
| owner reload | Owner only: hot-reload a command file without restarting. | `/owner reload <command>` |
| owner restart | Owner only: restart this shard/bot. | `/owner restart` |
| owner shutdown | Owner only: gracefully shut the bot down. | `/owner shutdown` |

## /reactionroles

Reaction roles — setup and manage.

| Name | Description | Usage |
| --- | --- | --- |
| reactionroles add | Admin only: add an emoji -> role pair to a reaction-role message. | `/reactionroles add <message_id> <emoji> <role> [required_role] [min_days] [min_level] [exclusive]` |
| reactionroles list | List reaction-role messages in this server. | `/reactionroles list` |
| reactionroles remove | Admin only: remove an emoji -> role pair from a reaction-role message. | `/reactionroles remove <message_id> <emoji>` |
| reactionroles toggle | Admin only: pause or resume the role buttons on a reaction-role message. | `/reactionroles toggle <message_id> <enabled>` |
| reactionroles setup | Admin only: post a reaction-role message with emoji -> role pairs. | `/reactionroles setup <title> [channel] [pairs] [description] [exclusive]` |

## /role

Role management and color roles.

| Name | Description | Usage |
| --- | --- | --- |
| role booster set | Set the booster role (grants it to current boosters too). | `/role booster set <role>` |
| role booster remove | Stop granting a booster role. | `/role booster remove` |
| role booster view | Show the current booster role. | `/role booster view` |
| role color-add | Admin only: register an existing role as a color role. | `/role color-add <role>` |
| role color-remove | Admin only: unregister a color role. | `/role color-remove <role>` |
| role color list | Show the available color roles. | `/role color list` |
| role color set | Set your color role. | `/role color set <color>` |
| role color custom | Set a custom color — creates your own personal color role. | `/role color custom <hex>` |
| role color remove | Remove your color role. | `/role color remove` |
| role menu create | Post a new role menu. | `/role menu create <title> [description] [channel]` |
| role menu add | Add a role option to a menu. | `/role menu add <menu_id> <role> <label> [emoji] [description] [required_role] [min_days] [min_level]` |
| role menu remove | Remove a role option from a menu. | `/role menu remove <menu_id> <role>` |
| role menu list | List this server's role menus. | `/role menu list` |
| role menu delete | Delete a role menu (and its message). | `/role menu delete <menu_id>` |
| role status add | Admin: add a status → role rule. | `/role status add <text> <role>` |
| role status remove | Admin: remove a status rule. | `/role status remove <text>` |
| role status list | List status role rules. | `/role status list` |
| role temp give | Grant a temporary role. | `/role temp give <user> <role> <duration> [reason]` |
| role temp list | List active temporary roles in this server. | `/role temp list` |
| role temp remove | Remove a temporary role early. | `/role temp remove <user> <role>` |

## /staff

Staff tools — bot flags, errors, and antinuke.

| Name | Description | Usage |
| --- | --- | --- |
| staff antinuke-status | Staff only: show anti-nuke settings and recent anti-nuke events. | `/staff antinuke-status` |
| staff botflag-clear | Staff only: clear a bot flag (marks it reviewed, records who cleared it). | `/staff botflag-clear <user>` |
| staff botflag | Staff only: show one account's bot suspicion score breakdown. | `/staff botflag <user>` |
| staff botflags | Staff only: list recently flagged (suspected bot) accounts. | `/staff botflags [status]` |
| staff bottrack | Staff only: join stats — total / flagged / bot joins today and this week, plus raid-watch status. | `/staff bottrack` |
| staff error | Staff only: show full details of one error log entry. | `/staff error <id>` |
| staff errors-clear | Owner only: clear resolved or old error logs. | `/staff errors-clear <confirm> [scope]` |
| staff errors | Staff only: show the most recent error logs. | `/staff errors [level] [command]` |
| staff antinuke-setup | Admin only: configure anti-nuke protection for this server. | `/staff antinuke-setup [enabled] [action] [threshold] [whitelist_role]` |

## /starboard

Starboard setup and configuration.

| Name | Description | Usage |
| --- | --- | --- |
| starboard image-setup | Admin: send starred image/video posts to their own starboard channel. | `/starboard image-setup [channel] [threshold]` |
| starboard setup | Admin only: set the starboard channel and star threshold. | `/starboard setup <channel> [threshold] [emoji]` |

## /steam

Steam account linking and info.

| Name | Description | Usage |
| --- | --- | --- |
| steam profile | Show a Steam profile (linked account, or a Steam ID/vanity). | `/steam profile [user] [steam]` |
| steam link | Link your Steam profile (64-bit ID, vanity name, or profile URL). | `/steam link <steam>` |

## /sticky

Sticky messages that stay at the bottom of a channel.

| Name | Description | Usage |
| --- | --- | --- |
| sticky remove | Remove the sticky message from a channel. | `/sticky remove [channel]` |
| sticky set | Set a sticky message that stays at the bottom of a channel. | `/sticky set <text> [channel]` |

## /stream

Stream announcements and live checks.

| Name | Description | Usage |
| --- | --- | --- |
| stream add | Admin only: watch a streamer and announce when they go live. | `/stream add <platform> <channel> <notify_channel> [ping_role] [live_channel]` |
| stream announce | Manually announce a stream is live (for Facebook/TikTok, or as an override). | `/stream announce <platform> <url> [title] [channel]` |
| stream check | Admin only: check right now whether a watched streamer is live. | `/stream check <platform> <channel>` |
| stream clip-toggle | Admin only: toggle whether a streamer's live announcements include their latest clip/video. | `/stream clip-toggle <streamer> <enabled>` |
| stream list | List all watched streamers in this server and whether each is live. | `/stream list` |
| stream remove | Admin only: stop watching a streamer. | `/stream remove <platform> <channel>` |
| stream template view | Show the current template and a preview. | `/stream template view` |
| stream template set | Set a new template (must contain {name}, max 100 chars). | `/stream template set <template>` |
| stream template reset | Go back to the default template. | `/stream template reset` |

## /suggest

Suggestions and suggestion settings.

| Name | Description | Usage |
| --- | --- | --- |
| suggest server | Submit a suggestion for this server (modal: title + details). | `/suggest server` |
| suggest feature | Suggest a feature for Oracle Raven (modal: title + details). | `/suggest feature` |
| suggest status | See the status of your own suggestions. | `/suggest status` |
| suggest setup | Admin only: set the channel suggestions are posted to. | `/suggest setup <channel>` |

## /tempvc

Temporary voice channels.

| Name | Description | Usage |
| --- | --- | --- |
| tempvc limit | Set the user limit for your temp channel. | `/tempvc limit <limit>` |
| tempvc lock | Lock your temp channel (only you + people already in can join). | `/tempvc lock` |
| tempvc unlock | Unlock your temp channel. | `/tempvc unlock` |
| tempvc rename | Rename your temp channel. | `/tempvc rename <name>` |
| tempvc kick | Kick someone from your temp channel. | `/tempvc kick <user>` |
| tempvc claim | Claim a temp channel whose owner left. | `/tempvc claim` |
| tempvc afkchannel-setup | Admin: auto-create a second AFK voice channel when the first fills up. | `/tempvc afkchannel-setup <enabled> [afk_channel] [max_users]` |
| tempvc setup add | Create a new temp VC hub channel in a category. | `/tempvc setup add <category> <name>` |
| tempvc setup remove | Remove a temp VC hub (deletes the channel if the bot made it). | `/tempvc setup remove <create_channel>` |
| tempvc setup list | List this server's temp VC hubs. | `/tempvc setup list` |
| tempvc setup template | Set, view, or clear a hub's temp channel name template. | `/tempvc setup template <hub> [template] [reset]` |

## /ticket

Support tickets — setup and manage.

| Name | Description | Usage |
| --- | --- | --- |
| ticket add | Add a user to this ticket. | `/ticket add <user>` |
| ticket claim | Claim this ticket (support staff or admin). | `/ticket claim` |
| ticket close | Close this ticket (creator, support, or admin). | `/ticket close [reason]` |
| ticket panel create | Post a new ticket panel. | `/ticket panel create <title> [category] [staff_role] [channel] [description]` |
| ticket panel list | List all ticket panels in this server. | `/ticket panel list` |
| ticket panel delete | Delete a ticket panel (existing tickets are untouched). | `/ticket panel delete <id>` |
| ticket ratings | Staff: show ticket support ratings (average, count, recent). | `/ticket ratings` |
| ticket remove | Remove a user from this ticket. | `/ticket remove <user>` |
| ticket setup | Admin only: post the ticket panel in a channel. | `/ticket setup [channel]` |

## /tools

Posting, scheduling, and automation tools.

| Name | Description | Usage |
| --- | --- | --- |
| tools afk-list | List everyone currently AFK in this server. | `/tools afk-list` |
| tools afk-remove | Clear your AFK status. | `/tools afk-remove` |
| tools afk | Mark yourself AFK — people who mention you will be told why. | `/tools afk [reason]` |
| tools announce | Admin only: post an announcement embed in a channel. | `/tools announce <channel> <title> <description> [color] [image] [footer] [ping] [plain]` |
| tools autopublish add | Admin: auto-publish messages in an announcement channel. | `/tools autopublish add <channel>` |
| tools autopublish remove | Admin: stop auto-publishing a channel. | `/tools autopublish remove <channel>` |
| tools autopublish list | List the channels that auto-publish. | `/tools autopublish list` |
| tools autoresponder add | Add an automatic reply | `/tools autoresponder add <trigger> <response> [match]` |
| tools autoresponder remove | Remove an automatic reply | `/tools autoresponder remove <trigger>` |
| tools autoresponder toggle | Turn one reply on or off without deleting it | `/tools autoresponder toggle <trigger> <enabled>` |
| tools autoresponder list | List all automatic replies | `/tools autoresponder list` |
| tools autorole set | Set the auto-role for new members | `/tools autorole set <role>` |
| tools autorole remove | Turn off the auto-role | `/tools autorole remove` |
| tools autorole view | Show the current auto-role and sticky-role settings | `/tools autorole view` |
| tools autorole sticky | Turn sticky roles on or off | `/tools autorole sticky <enabled>` |
| tools bookmark add | Save a message to your bookmarks. | `/tools bookmark add <message> [note]` |
| tools bookmark list | List your bookmarks. | `/tools bookmark list` |
| tools bookmark remove | Remove one of your bookmarks. | `/tools bookmark remove <id>` |
| tools event create | Staff: create a new event. | `/tools event create <title> <when> [description] [channel]` |
| tools event list | List upcoming events. | `/tools event list` |
| tools event cancel | Admin: cancel an event. | `/tools event cancel <id>` |
| tools poll-end | Admin only: end a poll early and post the results. | `/tools poll-end <message_id>` |
| tools poll-results | Show the results of a poll (with a bar chart), live or ended. | `/tools poll-results <message>` |
| tools poll | Start a poll with up to 5 options (buttons, one vote each). | `/tools poll <question> <option1> <option2> [option3] [option4] [option5] [duration]` |
| tools reengage-optout | Stop (or resume) receiving "we miss you" messages from this server. | `/tools reengage-optout <choice>` |
| tools reengage-preview | Admin: show who would get a re-engagement message — sends nothing. | `/tools reengage-preview` |
| tools remind set | Set a personal reminder — I'll DM you when it's due. | `/tools remind set <time> <text>` |
| tools remind list | List your pending reminders in this server. | `/tools remind list` |
| tools remind cancel | Cancel one of your pending reminders. | `/tools remind cancel <id>` |
| tools remindme | Set a personal reminder — I'll DM you when it's due. | `/tools remindme <time> <text>` |
| tools rules-edit | Admin only: edit the server rules (updates the posted message in place). | `/tools rules-edit` |
| tools rules | Show the server rules. | `/tools rules` |
| tools schedule-cancel | Admin only: cancel a pending scheduled message. | `/tools schedule-cancel <id>` |
| tools schedule-list | Admin only: list pending scheduled messages. | `/tools schedule-list` |
| tools schedule | Admin only: schedule a message to be posted later. | `/tools schedule <channel> <time> <content> [title]` |
| tools translate | Translate text into another language. | `/tools translate <text> [to]` |
| tools reengage-setup enable | Admin: turn re-engagement DMs on. | `/tools reengage-setup enable [days] [channel]` |
| tools reengage-setup disable | Admin: turn re-engagement off. | `/tools reengage-setup disable` |
| tools reengage-setup status | Show the current re-engagement settings. | `/tools reengage-setup status` |
| tools rules-setup | Admin only: post the server rules embed (re-running edits the existing message). | `/tools rules-setup <channel>` |
| tools translate-setup | Admin only: set up auto-translation for channels. | `/tools translate-setup <channel> [target] [enabled]` |

## /utility

Info, stats, and server tools.

| Name | Description | Usage |
| --- | --- | --- |
| utility botstats | Show bot statistics from the database (commands, songs, uptime). | `/utility botstats` |
| utility countdown create | Create a countdown in a channel. | `/utility countdown create <title> <when> [channel]` |
| utility countdown list | List active countdowns in this server. | `/utility countdown list` |
| utility countdown cancel | Cancel a countdown. | `/utility countdown cancel <id>` |
| utility donate | Support Oracle Raven — donations keep the bot running. | `/utility donate` |
| utility embed create | Admin: build an embed and post it to a channel. | `/utility embed create` |
| utility embed edit | Admin: edit an existing bot-posted embed. | `/utility embed edit <message>` |
| utility embed list | Admin: list embeds the bot has built in this server. | `/utility embed list` |
| utility globalstats | Owner only: global totals across all servers. | `/utility globalstats` |
| utility guildstats | Show this server's stats (commands, songs, joins, warns). | `/utility guildstats` |
| utility help | List all commands, grouped by category. | `/utility help` |
| utility hostinfo | Owner only: show the host machine specs (OS, CPU, memory, disk, runtime). | `/utility hostinfo` |
| utility milestones | See the next member-count milestone and how close the server is. | `/utility milestones` |
| utility mystats | Show your own stats in this server. | `/utility mystats` |
| utility ping | Check the bot's latency — shard-aware, lists every shard. | `/utility ping` |
| utility serverinfo | Show information about this server. | `/utility serverinfo` |
| utility serverstats-toggle | Admin only: enable/disable an individual stat channel, or all stats. | `/utility serverstats-toggle <stat>` |
| utility shards | Show shard info (count, this shard, guilds per shard, latency). | `/utility shards` |
| utility status | Show bot and host status (memory, uptime, guilds). | `/utility status` |
| utility topcommands | Top 10 most-used commands in this server. | `/utility topcommands` |
| utility topusers | Top 10 most active command users in this server. | `/utility topusers` |
| utility uptime | Show how long the bot has been online. | `/utility uptime` |
| utility userinfo | Show information about a user. | `/utility userinfo [user]` |
| utility milestone-setup | Admin only: set the channel for member-milestone celebrations. | `/utility milestone-setup <channel>` |
| utility serverstats-setup | Admin only: create the Server Stats category and live stat channels. | `/utility serverstats-setup [stats]` |
| utility setup | Open the guided setup wizard, or set welcome/log/ticket channels (admin only). | `/utility setup [welcome_channel] [log_channel] [ticket_category] [ticket_log_channel] [ticket_support_role]` |

## /verify

Verification setup and management.

| Name | Description | Usage |
| --- | --- | --- |
| verify start | Verify yourself in this server — get the verified role. | `/verify start` |
| verify toggle | Admin only: turn the verification gate on or off. | `/verify toggle <enabled>` |
| verify setup | Admin only: set up the verification gate (channel, role, mode). | `/verify setup <channel> <role> [mode]` |

## /weather

Weather forecasts and settings.

| Name | Description | Usage |
| --- | --- | --- |
| weather current | Current weather for a place (city, ZIP, or "lat,lon"). | `/weather current [location] [units]` |
| weather forecast | Daily forecast for a place (up to 7 days). | `/weather forecast [location] [days] [units]` |
| weather home set | Set your home location. | `/weather home set <location>` |
| weather home clear | Clear your home location. | `/weather home clear` |
| weather home view | Show your saved home location. | `/weather home view` |
| weather set | Admin only: set the default weather location and units for this server. | `/weather set [location] [units]` |

## /welcome

Welcome and goodbye messages.

| Name | Description | Usage |
| --- | --- | --- |
| welcome goodbye-toggle | Admin only: enable or disable goodbye messages. | `/welcome goodbye-toggle <enabled>` |
| welcome dm set | Set the welcome DM message (enables welcome DMs). | `/welcome dm set <message>` |
| welcome dm toggle | Turn welcome DMs on or off. | `/welcome dm toggle <enabled>` |
| welcome test | Admin only: send a preview welcome message for yourself. | `/welcome test` |
| welcome toggle | Admin only: enable or disable welcome messages. | `/welcome toggle <enabled>` |
| welcome goodbye-setup | Admin only: set the goodbye channel and message template. | `/welcome goodbye-setup <channel> [message]` |
| welcome setup | Admin only: set the welcome channel and message template. | `/welcome setup <channel> [message]` |
