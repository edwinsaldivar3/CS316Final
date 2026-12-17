const express = require('express');
const http = require('http');
const fs = require('fs');
const { WebSocketServer } = require('ws');

const app = express();

app.use(express.static('public'));

const server = http.createServer(app);
const websocket = new WebSocketServer({ server });

let accounts = JSON.parse(fs.readFileSync('accounts.json'));
let waiting = null;
let games = [];

const monsters = [
    { name: 'Charmander', type: 'Fire', speed: 12 },
    { name: 'Squirtle', type: 'Water', speed: 10 },
    { name: 'Bulbasaur', type: 'Grass', speed: 11 }
];

// Save account information

function save(account) {
    fs.writeFileSync(
        'account_' + account.id + '.json',
        JSON.stringify(account, null, 4)
    );
}

function load(id) {
    return JSON.parse(fs.readFileSync('account_' + id + '.json'));
}

function send(socket, data) {
    if (socket && socket.readyState === 1) {
        socket.send(JSON.stringify(data));
    }
}

function account(socket) {
    return load(socket.id);
}

// Create the player's team

function team(player) {
    let order = [player.starter];

    for (let i = 0; i < 3; i++) {
        if (i !== player.starter) {
            order.push(i);
        }
    }

    let result = [];

    for (let i = 0; i < order.length; i++) {
        let monster = monsters[order[i]];

        result.push({
            name: monster.name,
            type: monster.type,
            speed: monster.speed,
            hp: 100,
            pp: [10, 8, 6, 4]
        });
    }

    return result;
}

// Display account information and leaderboard

function view(socket) {
    let player = account(socket);
    let ranks = [];
    let leaders = [];
    let rank = 0;

    for (let i = 0; i < accounts.length; i++) {
        ranks.push(load(accounts[i].id));
    }

    ranks.sort((a, b) => b.wins - a.wins);

    for (let i = 0; i < ranks.length; i++) {
        if (ranks[i].id === player.id) {
            rank = i + 1;
        }

        leaders.push({
            username: ranks[i].username,
            wins: ranks[i].wins
        });
    }

    send(socket, {
        type: 'account',
        account: player,
        rank: rank,
        leaders: leaders
    });
}

// Send the current battle information

function state(game, events = []) {
    for (let i = 0; i < 2; i++) {
        let messages = [];

        for (let j = 0; j < events.length; j++) {
            let event = events[j];

            messages.push({
                side: event.side,
                kind: event.kind,
                text: event.text,
                faint: event.faint,
                mine: event.side === i
            });
        }

        send(game.sockets[i], {
            type: 'battle',
            mine: game.teams[i],
            enemy: game.teams[1 - i],
            active: game.active[i],
            other: game.active[1 - i],
            pending: game.actions[i] !== null,
            events: messages,
            mode: game.mode,
            potions: game.potions[i]
        });
    }
}

// Finish the battle and reward the winner

function finish(game, winner, reason) {
    if (game.done) {
        return;
    }

    game.done = true;

    if (winner !== -1 && game.sockets[winner]) {
        let player = account(game.sockets[winner]);

        player.wins++;
        player.coins += 20;

        save(player);
    }

    for (let i = 0; i < 2; i++) {
        let socket = game.sockets[i];

        if (socket) {
            socket.game = null;

            let message;

            if (winner === -1) {
                message = reason;
            } else if (i === winner) {
                message = 'You win! +20 coins ' + reason;
            } else {
                message = 'You lose! ' + reason;
            }

            send(socket, {
                type: 'end',
                message: message
            });

            view(socket);
        }
    }

    for (let i = 0; i < games.length; i++) {
        if (games[i] === game) {
            games.splice(i, 1);
            break;
        }
    }
}

// Start a computer or multiplayer battle

function start(socket, opponent) {
    let player = account(socket);
    let enemy;
    let mode;

    if (opponent) {
        enemy = account(opponent);
        mode = 'PvP';
    } else {
        enemy = {
            starter: Math.floor(Math.random() * 3),
            potions: 1
        };

        mode = 'Computer';
    }

    let game = {
        sockets: [socket, opponent],
        teams: [team(player), team(enemy)],
        active: [0, 0],
        actions: [null, null],
        potions: [player.potions, enemy.potions],
        mode: mode,
        done: false
    };

    socket.game = game;

    if (opponent) {
        opponent.game = game;
    }

    games.push(game);
    state(game);
}

// Check if the selected action is allowed

function valid(game, i, action) {
    let pokemon = game.teams[i][game.active[i]];

    if (action.kind === 'switch') {
        return Number.isInteger(action.index) &&
            action.index >= 0 &&
            action.index < 3 &&
            action.index !== game.active[i] &&
            game.teams[i][action.index].hp > 0;
    }

    if (pokemon.hp <= 0) {
        return false;
    }

    if (action.kind === 'item') {
        return game.potions[i] > 0 && pokemon.hp < 100;
    }

    return action.kind === 'attack' &&
        Number.isInteger(action.index) &&
        action.index >= 0 &&
        action.index < 4 &&
        pokemon.pp[action.index] > 0;
}

// Randomly select an action for the computer

function computer(game) {
    let pokemon = game.teams[1][game.active[1]];
    let choices = [];

    for (let i = 0; i < 4; i++) {
        if (pokemon.pp[i] > 0) {
            choices.push({
                kind: 'attack',
                index: i
            });
        }
    }

    if (game.potions[1] > 0 && pokemon.hp < 50) {
        choices.push({
            kind: 'item'
        });
    }

    for (let i = 0; i < 3; i++) {
        if (i !== game.active[1] && game.teams[1][i].hp > 0) {
            choices.push({
                kind: 'switch',
                index: i
            });
        }
    }

    if (choices.length === 0) {
        return { kind: 'exhausted' };
    }

    let random = Math.floor(Math.random() * choices.length);

    return choices[random];
}

// Process both players' actions

function resolve(game) {
    let events = [];
    let first = 0;

    if (game.teams[1][game.active[1]].speed >
        game.teams[0][game.active[0]].speed) {
        first = 1;
    }

    let order = [first, 1 - first];

    // Switching and using potions happen before attacks

    if (game.actions[order[0]].kind === 'attack' &&
        game.actions[order[1]].kind !== 'attack') {
        order = [order[1], order[0]];
    }

    for (let j = 0; j < order.length; j++) {
        let i = order[j];

        let action = game.actions[i];
        let pokemon = game.teams[i][game.active[i]];
        let enemy = game.teams[1 - i][game.active[1 - i]];

        if (pokemon.hp <= 0) {
            continue;
        }

        if (action.kind === 'exhausted') {
            pokemon.hp = 0;
            continue;
        }

        if (action.kind === 'switch') {
            game.active[i] = action.index;

            events.push({
                side: i,
                kind: 'switch',
                text: 'Switched monster'
            });
        } else if (action.kind === 'item') {
            if (game.sockets[i]) {
                let player = account(game.sockets[i]);

                player.potions--;
                save(player);
            }

            game.potions[i]--;

            pokemon.hp += 40;

            if (pokemon.hp > 100) {
                pokemon.hp = 100;
            }

            events.push({
                side: i,
                kind: 'item',
                text: pokemon.name + ' healed'
            });
        } else {
            pokemon.pp[action.index]--;

            let powers = [15, 20, 25, 30];
            let damage = powers[action.index];

            // Calculate type advantages

            if (
                (pokemon.type === 'Fire' && enemy.type === 'Grass') ||
                (pokemon.type === 'Grass' && enemy.type === 'Water') ||
                (pokemon.type === 'Water' && enemy.type === 'Fire')
            ) {
                damage *= 2;
            } else if (
                (enemy.type === 'Fire' && pokemon.type === 'Grass') ||
                (enemy.type === 'Grass' && pokemon.type === 'Water') ||
                (enemy.type === 'Water' && pokemon.type === 'Fire')
            ) {
                damage /= 2;
            }

            damage = Math.ceil(damage);

            enemy.hp -= damage;

            if (enemy.hp < 0) {
                enemy.hp = 0;
            }

            events.push({
                side: i,
                kind: 'attack',
                text: pokemon.name + ' dealt ' + damage + ' damage',
                faint: enemy.hp === 0
            });
        }
    }

    game.actions = [null, null];

    // Check for fainted Pokemon

    for (let i = 0; i < 2; i++) {
        if (game.teams[i][game.active[i]].hp === 0) {
            let next = -1;

            for (let j = 0; j < 3; j++) {
                if (game.teams[i][j].hp > 0) {
                    next = j;
                    break;
                }
            }

            if (next === -1) {
                state(game, events);
                finish(game, 1 - i, '');
                return;
            }

            game.active[i] = next;
        }
    }

    state(game, events);
}

// Handle players leaving a battle

function leave(socket, disconnected) {
    if (waiting === socket) {
        waiting = null;
    }

    if (socket.game) {
        let game = socket.game;

        if (disconnected) {
            finish(game, -1, 'Battle disconnected. No wins or losses.');
        } else if (game.mode === 'Computer') {
            finish(game, -1, 'Battle left.');
        } else {
            let winner = 1 - game.sockets.indexOf(socket);

            finish(game, winner, 'Battle left.');
        }
    }
}

// Handle WebSocket connections

websocket.on('connection', socket => {
    socket.alive = true;

    socket.on('pong', () => {
        socket.alive = true;
    });

    socket.on('message', raw => {
        try {
            let message = JSON.parse(raw);

            // Login and account creation

            if (message.type === 'create' || message.type === 'login') {
                if (socket.id) {
                    return;
                }

                if (message.type === 'create') {
                    if (
                        typeof message.username !== 'string' ||
                        !message.username.trim() ||
                        typeof message.password !== 'string' ||
                        !message.password.trim() ||
                        ![0, 1, 2].includes(message.starter)
                    ) {
                        throw Error('Complete all fields');
                    }

                    for (let i = 0; i < accounts.length; i++) {
                        if (accounts[i].username === message.username) {
                            throw Error('Username already exists');
                        }
                    }

                    let id = 1;

                    for (let i = 0; i < accounts.length; i++) {
                        if (accounts[i].id >= id) {
                            id = accounts[i].id + 1;
                        }
                    }

                    save({
                        id: id,
                        username: message.username,
                        starter: message.starter,
                        wins: 0,
                        coins: 0,
                        potions: 1
                    });

                    accounts.push({
                        id: id,
                        username: message.username,
                        password: message.password
                    });

                    fs.writeFileSync(
                        'accounts.json',
                        JSON.stringify(accounts, null, 4)
                    );
                }

                let player;

                for (let i = 0; i < accounts.length; i++) {
                    if (
                        accounts[i].username === message.username &&
                        accounts[i].password === message.password
                    ) {
                        player = accounts[i];
                        break;
                    }
                }

                if (!player) {
                    throw Error('Incorrect username or password');
                }

                for (let client of websocket.clients) {
                    if (
                        client !== socket &&
                        client.id === player.id &&
                        client.readyState === 1
                    ) {
                        throw Error('Account already logged in');
                    }
                }

                socket.id = player.id;

                send(socket, { type: 'login' });
                view(socket);

                return;
            }

            if (!socket.id) {
                throw Error('Log in first');
            }

            // Logout

            if (message.type === 'logout') {
                save(account(socket));
                leave(socket, false);

                socket.id = null;

                send(socket, { type: 'logout' });
            }

            // Return to main menu

            else if (message.type === 'menu') {
                leave(socket, false);

                send(socket, { type: 'menu' });
                view(socket);
            }

            else if (message.type === 'view') {
                view(socket);
            }

            // Start a battle

            else if (message.type === 'play') {
                if (socket.game || waiting === socket) {
                    throw Error('Already playing or waiting');
                }

                if (message.mode === 'Computer') {
                    start(socket, null);
                } else if (waiting && waiting.readyState === 1) {
                    let opponent = waiting;

                    waiting = null;

                    start(opponent, socket);
                } else {
                    waiting = socket;

                    send(socket, { type: 'waiting' });
                }
            }

            // Receive battle actions

            else if (message.type === 'action') {
                let game = socket.game;

                if (!game || game.done) {
                    return;
                }

                let i = game.sockets.indexOf(socket);

                if (game.actions[i] || !valid(game, i, message)) {
                    throw Error('Invalid action');
                }

                game.actions[i] = message;

                if (game.mode === 'Computer') {
                    game.actions[1] = computer(game);
                }

                if (game.actions[0] && game.actions[1]) {
                    resolve(game);
                } else {
                    state(game);
                }
            }

            // Purchase potions

            else if (message.type === 'buy') {
                if (socket.game) {
                    throw Error('Finish battle first');
                }

                let player = account(socket);

                if (message.item === 'potion') {
                    if (player.coins < 10) {
                        throw Error('Not enough coins');
                    }

                    player.coins -= 10;
                    player.potions++;
                } else {
                    throw Error('Unknown item');
                }

                save(player);
                view(socket);
            }
        } catch (error) {
            send(socket, {
                type: 'error',
                message: error.message
            });
        }
    });

    socket.on('close', () => {
        leave(socket, true);
    });
});

// Check for disconnected players

setInterval(() => {
    websocket.clients.forEach(socket => {
        if (!socket.alive) {
            socket.terminate();
            return;
        }

        socket.alive = false;
        socket.ping();
    });
}, 5000);

server.listen(process.env.PORT || 3000);
