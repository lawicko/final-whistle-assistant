# 6.0.0
- Fixed additional columns display on `/players`
- Fixed special abilities star character on `/players` that was tied to `FontAwesome`
- Replaced new tags on /players with their fill version `\f5af`
- Fixed site not processing due to markup changes for `/player`
- Fixed computed properties table additions formatting on `/players`
- Fixed match history in the new `Matches` tab
- Fixed star character in the injuries table that was tied to `FontAwesome`
- Fixed tags on `/training#Reports`
- Fixed additional info on `/training#Reports`
- Fixed header on `/lineup`
- Fixed `/lineup` Set Pieces tab missing character from `FontAwesome`
- Fixed basic row highlighting on `/players` and `/training#Reports`

# 6.1.0
- Fixed tranfer list additions on `transfer#Market`, `transfer#Bids` and `transfer#Watchlist`
- Fixed match data indicators and senior/youth markers on `/fixtures`
- Added spacing between `DP` and `Exp` column on `/players` to be able to tell what's what at first glance
- Updated styling of custom elements on `/players` to make them align better with the new themes
- Fixed additional info appearing on a new line on `/players`
- Fixed match data indicators on `/league`
- Fixed player matches senior/youth markers on `/player`
- Fixed league shortcuts and aligned the button styles on `/league`
- Fixed additional info for opponent players
- Fixed persistent row highlighting (the one with keyboard shortcuts) for opponent players
- Fixed academy performance color indicator colors
- Added training simulation with badger to academy drafts

# 6.1.1
- Fixed special talents not read properly on `/player` resulting in special talents not showing properly on `/players`
- Fixed player talent not read properly on `/player`
- Fixed special talent symbol not showing in the table header on `/players` when using custom special talents column

# 6.1.2
- Fixed the future matches formation indicator colors (default: orange, specific: green)
- Fixed the small junior/senior indicator size on `/fixtures`

# 6.1.3
- Fixed the processing on opponent club `#Squad` and `#Fixtures` pages

# 6.2.0
- Changed the color of the potential rise indicator to blue on the `/player` Training tab
- Fixed the processing on `/player` Reports tab
- Fixed parsing of the player experience value on `/player`

# 6.2.1
- Fixed the experience custom column colors on `/players`
- Fixed the persistent highlight removal with context menu

# 6.2.2
- Fixed `NT` and `NT Friendly` game minutes being counted towards injuries
- Fixed players from other teams only show the 20 last matches and no count of minutes without injuries

# 6.3.0
- Moved the injuries table to the right side and updated the styles
- Fixed the transfer list footer to top relocation
- Reverted the color change of the potential rise indicator on the `/player` Training tab since it was fixed in the game
- Implemented special talents modifiers on the `/player` page ([#55](https://github.com/lawicko/final-whistle-assistant/issues/55))

# 6.4.0
- Added scroll block for `/lineup`

# 6.5.0
- Fixed tooltips on `/player`
- Fixed `/lineup#setPieces` that was broken after UI changes mid-season

# 6.5.1
- Refactored `/lineup#setPieces` to use native styling

# 6.5.2
- Added clickability to the recommended players for easier assignment

# 6.6.0
- Added visual effect to the rows of players already in lineup on `/lineup`
- Moved the control checkboxes for controlling the additional info on `/club#Squad` below the tabs as the tabs were extended in the last visual update of the game and the control checkboxes did not fit on the page horizontally anymore
- Implemented long shot calculation to Set Pieces screen ([#61](https://github.com/lawicko/final-whistle-assistant/issues/61))
- Added visual effect to the rows of selected players on `/lineup`

# 6.6.1
- Added database backup compression and decompression

# 6.7.0
- Fixed the special talent modifier tooltip positioning on `/players`
- Replaced the old question mark tooltip icon with the new `i` icon
- Refactored the `/lineup` to support descriptive form indicators
- Moved the arrogance treshold input field to the formation list toolbar
- Implemented special talents toggle for `/lineup` pages
- Refactored the `/lineup` for better user experience
- Added skill highlight when switching between special talents
- Fixed the goal icon missing from the `/player` matches tab after the game UI updates - replaced with emoji
- Fixed `/league` fixtures tab not being properly processed (no data collection indicator) because the table class has changed in the game
- Fixed database decompression on chromium

# 6.7.1
- Scout report player data save to db broken after scouting update some time ago
- Add 50% reduction for advanced positions for midfield dominance popup
- Move lineup -> triggers -> save button below the conditions
- Lift restrictions for displaying advanced development and estimated potential
- Display personalities on Lineup->Formation and Lineup->Player Orders

# 6.7.2
- Fixed training simulation button on the player profile (not showing after Scout button was removed in some scenarios)

# 6.7.3
- Made the <body> node the `alwaysPresentNode` to fix the extension after 06.12.2026 pudate

# 7.0.0
- New match analyzer: the match report is parsed into a structured event model (all event types, including extra time, penalty shootouts, offside and in-match penalties) and rendered as a filterable timeline on the analysis page
- Over/underperformance engine: report actions are judged against the skills and form collected for each player, with support for hidden skills (approximations) and dated snapshots picked per match date
- Performance tab lists every match-day player for both teams, grouped by club (with flags); players without judged actions are marked with 0 actions
- Missing-skills popup on the match page: opens the profiles of every match-day player whose skills or form are not collected yet; the Analyze button appears once collection is complete (or the popup is dismissed)
- Substituted-in players get the position of the player they replaced, tracked through in-match position moves and swaps; players mentioned in the report without an id are resolved against the squads and the report's own links
- Player names in event titles are always clickable links; missed shots and post hits show who was shooting
- Injuries are marked with 🤕 and injury escalations with 😵 in the timeline
- Best & worst performers with awarded points per player (plain number, factor breakdown on hover); award factors include fouls, yellow cards, conceded-goal mistakes for keepers and defenders, clean sheets and possessions lost (-1 per underperformed lost duel, intercepted or blocked pass)
- Fouls and cards are listed in a line under the performance tab's action table (they carry no skill judgment, so no over/on par/under columns)
- Aerial duels are judged with the game manual formula: (BC or TA × 1.2 + AE × 1.8) / 3, with AE counted at most 10 points above BC/TA; displayed as `[Formula]` like long shots, with band labels for hidden skills