# Match analyzer
This is the new match analyzer for FinalWhistle.org football manager game. The games (football matches) are presented to the user on the game website as a series of events, called opportunities, involving players from both teams. Eeach club gets a number of opportunities during the game and each opportunity is split into phases.

Main goal of this refactoring is to be able to disect every match in great detail by first parsing it to the known data format using javascript and then presenting the result of the analisis to the user as HTML static website.

Sample match reports are provided in the match-analyzer-guide/match-reports folder, each with .match extension. These are standard utf-8 text files containing html output of the games match engine.

The match events data structure blueprint is in the match-analyzer-guide/match-events-data-structure-bluepring.js file, however this is just an initial idea and can be a subject to change.

Each opportunity shares a common shape (minute, team, result, phase sequence), while phase-specific roles (passer, shooter, defender) live inside individual step objects or dedicated sub-properties.

Key Patterns to Use

    Discriminated Union (type field): Discriminators (type: 'OPPORTUNITY', type: 'INJURY', type: 'SUBSTITUTION') allow you to safely run switch (event.type) or if (phase.type === 'GOAL_ATTEMPT') just like pattern matching an enum in Swift.

    Getters for Direct Access: Adding ES6 get properties (shooter, cornerTaker, defender) to the opportunity object removes the need to manually iterate through phases every time you want to find who took the shot or corner.

    Factory Functions / Classes: If you are building parser logic, instantiate these objects via a factory function that standardizes default/null values for optional roles (e.g., if there's no corner in an opportunity, cornerTaker cleanly evaluates to null).

The user will have access to the exact skills of his players, for example an outfileder:
Scoring	56
Off. Pos.	76
Ball Control	55
Passing	9
Aerial Ability	27
Constitution	38
Tackling	13
Def. Pos.	7

A goalkeeper:
Reflex	71
Positioning	68
Interceptions	26
Ball Control	28
Organization	18

However the user will not have access to the opposite team exact skills, only evaluations. The function below describes how the exact skill value is converted into descriptive evaluation:

```
export function skillDescriptionFromClass(value) {
    switch (value) {
        case 10:
            return "awf"
        case 20:
            return "poor"
        case 30:
            return "weak"
        case 40:
            return "dec"
        case 50:
            return "good"
        case 60:
            return "exc"
        case 70:
            return "sup"
        case 80:
            return "bri"
        case 90:
            return "awe"
        default:
            console.warn("Unknown class: ", className)
            return "dec"
    }
}
```
So for example a value 15 will be described as awful (awf) and value 40 as decent (dec).

Based on that, and given that the match reports contain the quality of the actions made by players based on those skills, we should be able to calculate how many times each player over or underperformed.

I have started the implementation of all the above, you can see that in the match_analyser.js at the top of the file until you reach the marker:
// --------------- OLD CODE BELOW ---------------------

Also in the match_analyser.+discovery.js are some of the new things like event types and tokens for determining event types and some other basic utility functions.