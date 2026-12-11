// Array of match timeline events
const matchEvents = [
    {
        type: 'OPPORTUNITY',
        minute: 7,
        team: 'Legion Lublin F.C.',
        outcome: 'CLEARED', // e.g. 'GOAL', 'SAVED', 'CLEARED', 'OUT'
        scoreAfter: [0, 0],

        // Abstracted helper accessors for easy consumption
        get shooter() { return this.phases.find(p => p.type === 'GOAL_ATTEMPT')?.shooter || null; },
        get cornerTaker() { return this.phases.find(p => p.type === 'CORNER')?.passer || null; },
        get primaryDefender() { return this.phases.slice(-1)[0]?.defender || null; },

        // Chronological phases that make up this opportunity
        phases: [
            {
                type: 'OPEN_PLAY',
                zone: 'Midfield',
                passer: { name: 'Claus Kjer', position: 'LB', quality: 'weak', trajectory: 'low' },
                receiver: { name: 'Jarosław Telenga', position: 'LM', quality: 'weak' },
                assistant: { name: 'Karol Nowotnik', position: 'RM', quality: 'good', positioning: 'perfect' },
                defender: { name: 'Karol Nowotnik', position: 'RM', action: 'tackle', quality: 'decent' },
                foulCommittedBy: { name: 'Karol Nowotnik', position: 'RM' }
            },
            {
                type: 'FREE_KICK',
                passer: { name: 'Nils Andreasson', position: 'CM', quality: 'good', trajectory: 'high' },
                receiver: { name: 'Henryk Gojtowski', position: 'FW', quality: 'good' },
                assistant: { name: 'Nohr Hyldgaard', position: 'RB', quality: 'excellent', positioning: 'decent' },
                defender: { name: 'Nohr Hyldgaard', position: 'RB', action: 'tackle', quality: 'decent' },
                outcome: 'CONTROLLED'
            },
            {
                type: 'GOAL_ATTEMPT',
                shooter: { name: 'Henryk Gojtowski', position: 'FW', quality: 'good' },
                goalkeeper: { name: 'Väinämö Kalliomäki', position: 'GK', action: 'save', quality: 'superb' },
                outcome: 'CORNER_CONCEDED'
            },
            {
                type: 'CORNER',
                passer: { name: 'Nils Andreasson', position: 'CM', quality: 'excellent', trajectory: 'high' },
                receiver: { name: 'Milenko Ćelić', position: 'CB', quality: 'good' },
                defender: { name: 'Nohr Hyldgaard', position: 'RB', action: 'clearance', quality: 'excellent' },
                outcome: 'CLEARED'
            }
        ]
    },
    {
        type: 'INJURY',
        minute: 7,
        player: { name: 'Milenko Ćelić', position: 'CB' },
        severity: 'light'
    },
    {
        type: 'SUBSTITUTION',
        minute: 46,
        playerIn: { name: '...', position: '...' },
        playerOut: { name: '...', position: '...' }
    }
];