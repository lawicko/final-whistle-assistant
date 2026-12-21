# New match page guide
Recently the game has update how the match page is displayed. It was a complete overhaul so the current script that is supposed to process the match page - content-scripts/pages/match.js stopped working.

I would like to implement a new script that will process the new match page. For compatibility reasons the old match.js script needs to remain operational. The new match page comes in two flavors:
1. Modern
2. Classic

## Modern
Modern is a complete new match page with completely new match report, structured differently to what the current match analyzer at content-scripts/pages/match/match_analyser.js is used to seeing. We will need a new parser to be able to parse the new match report into the same models we used before.

## Classic
Classic is a completely new match page, but the match report itself (which is presented on the new match page) stays mostly the same. So we should be able to use the existing parser to parse the match report, but the page itself, where the data like match date, statistics, squads etc. live is completely new - it's the same as in the Modern version.

The goal is to be able to parse the new match page for both the Modern and Classic variants, and produce the same models as we are currently doing in existing files. Users of the site can still open all 3 versions as they want, so we need to be able to fallback from one processing to another to always be able to parse the page and analyze the match.

## Aditional constraints
The previous match page presented match report in a special panel, and I attached the analyze button to that panel to start the analyzer as soon as the user visited all the profiles of players that took part in the game. On the new match page we will need to rethink that approach. First let's analyze some of the new controls available on the new match page.

There are some buttons on the new match page that enable/disable the visibility of the statistics, tactics and lineup:
- statistics css selector - button[aria-label="Stats"]
- tactics css selector - button[aria-label="Tactics"]
- lineup css selector - button[aria-label="Lineup"]
To be able to gather all the info we used to gather from the old match page, I believe we need user to toggle them. Please check that because it is also possible that the panels they bring into views are already readable in the page sources without them being visible on screen. If they ineed need to be toggled, then we will need to guide the user to toggle them one by one by showing a helping dialogs on top of them. Please come up with styling yourself, just don't make it too invasive.

Additionally there is a new additional match statistics button (css selector button.match-report-v2__stats-more-btn:nth-child(1)) which shows additional match statistics. Once again, please asses if the user needs to toggle it to get the additional match statistics data. If yes we will need to also make it a part of the guidance for the users before we make sure users have all the participating players profiles and can move on to analyzing the match.

I believe all of the necessary information you can establish by analyzing sample match reports I listed in the next section. After you do this, you should be able to come up with a plan to implement the following desired behavior:
1. User enters the new match page
2. Basic data like match date, competition type etc. is gathered
3. We make sure the result is available and if not, guide user to tap the show result button (css selector button[aria-label="Show result"])
4. We make sure the statistics, tactics and lineup are available, and if not guide the user to tap on the corresponding buttons
5. We make sure the additional match statistics are available, and if not guide the user to tap on the corresponding button
6. At this point we should have all the data to be able to save the match in the database, then we can try to make sure that the user has all the profiles of all paleyrs taking part in the game. For this we can re-use the functionality that already exists on the old match page - the popup with the players links for the players that don't have their profile saved.
7. After all the players taking part in the game have their profiles saved, we can enable the match analyzer functionality. On the old match page this manifested by adding the analyze button to the match report panel. On the new match page I would like you to keep the popup with the players links on screen and just show the analyze button there.

## Sample match pages & match reports
I have prepared some new match pages (outer HTML body element from the game website), where hopefully you can see how the new match page behaves in different settings. I have placed the new match pages in 
refactoring-guides/new-match-page/match-reports

### How to understand sample match pages naming
2026.12.16.radioactive-folded-classic.match - shows how the page looks when the user enters it for the first time without knowing the result, everything is folded.
2026.12.16.radioactive-expanded-classic.match - shows how the page looks when the user expands statistics, tactics and lineup sections and shows the result. I think the additional statistics are not expanded here. Classic match report.
2026.12.16.radioactive-expanded-modern.match - same like above but Modern match report.
2026.12.16.radioactive-expanded-modern-stats.match - same like above but whith the additional statistics expanded.

There are 4 matches in the samples all together, all following the same pattern.
