let url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
let websocket;
let loggedIn = false;
let data;
let page = 'login';
let pages = ['login', 'create', 'menu', 'leaders', 'details', 'inventory', 'store', 'battle'];

function el(id) {
    return document.getElementById(id);
}

function show(name) {
    page = name;

    for (let p of pages) {
        el(p).hidden = p !== name;
    }

    el('navigation').hidden = !loggedIn;
    el('message').textContent = '';
}

function connect() {
    websocket = new WebSocket(url);

    websocket.onmessage = event => receive(JSON.parse(event.data));

    websocket.onclose = () => {
        if (loggedIn) {
            show('menu');
            el('message').textContent = 'Disconnected. Reconnect to continue; no battle result recorded.';
        }

        setTimeout(connect, 1500);
    };

    websocket.onopen = () => {
        if (loggedIn && credentials) {
            send(credentials);
        }
    };
}

let credentials = null;
connect();

function send(message) {
    if (websocket.readyState !== WebSocket.OPEN) {
        alert('Not connected. Please try again.');
        return false;
    }

    websocket.send(JSON.stringify(message));
    return true;
}

el('remember').checked = localStorage.getItem('remember') === 'true';

if (el('remember').checked) {
    el('username').value = localStorage.getItem('username') || '';
}

function remember() {
    localStorage.setItem('remember', el('remember').checked);

    if (el('remember').checked) {
        localStorage.setItem('username', el('username').value);
    } else {
        localStorage.removeItem('username');
    }
}

el('remember').onchange = remember;
el('username').oninput = remember;

function login() {
    remember();

    credentials = {
        type: 'login',
        username: el('username').value,
        password: el('password').value
    };

    send(credentials);
}

function create() {
    let username = el('newUser').value;
    let password = el('newPass').value;
    let starter = el('starter').value;

    if (!username.trim() || !password.trim() || starter === '') {
        alert('Complete all fields');
        return;
    }

    credentials = {
        type: 'login',
        username: username,
        password: password
    };

    send({
        type: 'create',
        username: username,
        password: password,
        starter: Number(starter)
    });
}

function goMenu() {
    send({ type: 'menu' });
}

function logout() {
    send({ type: 'logout' });
}

function openPage(name) {
    show(name);
    send({ type: 'view' });
}

function play(mode) {
    send({ type: 'play', mode: mode });
}

function buy(item) {
    send({ type: 'buy', item: item });
}

function receive(message) {
    if (message.type === 'error') {
        alert(message.message);
        return;
    }

    if (message.type === 'login') {
        loggedIn = true;
        show('menu');
    }

    if (message.type === 'logout') {
        loggedIn = false;
        credentials = null;
        el('password').value = '';

        if (el('remember').checked) {
            el('username').value = localStorage.getItem('username') || '';
        } else {
            el('username').value = '';
        }

        show('login');
    }

    if (message.type === 'menu') {
        show('menu');
    }

    if (message.type === 'waiting') {
        show('battle');
        el('mode').textContent = 'Waiting for another player...';
        el('arena').hidden = true;
        el('actions').textContent = '';
        el('switches').textContent = '';
        el('battleLog').textContent = '';
    }

    if (message.type === 'account') {
        data = message.account;

        let starters = ['Charmander', 'Squirtle', 'Bulbasaur'];

        el('info').textContent =
            'Username: ' + data.username +
            ' | Wins: ' + data.wins +
            ' | Rank: ' + message.rank +
            ' | Coins: ' + data.coins +
            ' | Starter: ' + starters[data.starter];

        el('items').textContent =
            'Charmander, Squirtle, Bulbasaur | Potions: ' + data.potions;

        el('balance').textContent = 'Coins: ' + data.coins;

        let table = el('ranking');
        table.textContent = '';

        let row = table.insertRow();
        let labels = ['Rank', 'Username', 'Wins'];

        for (let i = 0; i < labels.length; i++) {
            let th = document.createElement('th');
            th.textContent = labels[i];
            row.appendChild(th);
        }

        for (let i = 0; i < message.leaders.length; i++) {
            let row = table.insertRow();

            row.insertCell().textContent = i + 1;
            row.insertCell().textContent = message.leaders[i].username;
            row.insertCell().textContent = message.leaders[i].wins;
        }
    }

    if (message.type === 'battle') {
        renderBattle(message);
    }

    if (message.type === 'end') {
        el('actions').textContent = '';
        el('switches').textContent = '';
        el('battleLog').textContent = message.message;
        el('message').textContent = message.message;
    }
}

function button(parent, label, action, disabled) {
    let b = document.createElement('button');

    b.textContent = label;
    b.onclick = () => send(action);
    b.disabled = disabled;

    el(parent).appendChild(b);
}

function animate(id, cls) {
    let node = el(id);

    node.classList.remove(cls);
    node.classList.add(cls);

    setTimeout(() => node.classList.remove(cls), 500);
}

// Update the battle display

function renderBattle(message) {
    if (page !== 'battle') {
        show('battle');
    }

    el('arena').hidden = false;
    el('mode').textContent = message.mode + ' Battle';

    let player = message.mine[message.active];
    let enemy = message.enemy[message.other];

    // Pokemon images

    let sprites = {
        Fire: 'images/Charmender.jpeg',
        Water: 'images/Squirtel.png',
        Grass: 'images/Bulbasour.jpeg'
    };

    el('myName').textContent =
        player.name + ' (' + player.type + ') HP ' + player.hp + '/100';

    el('enemyName').textContent =
        enemy.name + ' (' + enemy.type + ') HP ' + enemy.hp + '/100';

    el('mySprite').innerHTML =
        '<img src="' + sprites[player.type] + '" alt="' + player.name + '">';

    el('enemySprite').innerHTML =
        '<img src="' + sprites[enemy.type] + '" alt="' + enemy.name + '">';

    el('myHP').style.width = player.hp + '%';
    el('enemyHP').style.width = enemy.hp + '%';

    let log = '';

    if (message.pending) {
        log = 'Waiting for opponent...';
    } else {
        for (let i = 0; i < message.events.length; i++) {
            if (i > 0) {
                log += ' | ';
            }

            log += message.events[i].text;
        }
    }

    el('battleLog').textContent = log;

    // Play battle animations

    for (let i = 0; i < message.events.length; i++) {
        let event = message.events[i];

        if (event.kind === 'attack') {
            if (event.mine) {
                animate('mySprite', 'attackRight');

                if (event.faint) {
                    animate('enemySprite', 'faint');
                }
            } else {
                animate('enemySprite', 'attackLeft');

                if (event.faint) {
                    animate('mySprite', 'faint');
                }
            }
        }
    }

    el('actions').textContent = '';
    el('switches').textContent = '';

    let names = {
        Fire: ['Ember', 'Flame Wheel', 'Fire Fang', 'Flamethrower'],
        Water: ['Bubble', 'Water Gun', 'Aqua Jet', 'Water Pulse'],
        Grass: ['Absorb', 'Vine Whip', 'Razor Leaf', 'Energy Ball']
    };

    // Create attack buttons

    for (let i = 0; i < 4; i++) {
        button(
            'actions',
            names[player.type][i] + ' PP ' + player.pp[i],
            { type: 'action', kind: 'attack', index: i },
            message.pending || player.pp[i] === 0
        );
    }

    button(
        'actions',
        'Potion (' + message.potions + ')',
        { type: 'action', kind: 'item' },
        message.pending || message.potions === 0 || player.hp === 100
    );

    // Create buttons for switching Pokemon

    for (let i = 0; i < 3; i++) {
        button(
            'switches',
            'Switch: ' + message.mine[i].name + ' HP ' + message.mine[i].hp,
            { type: 'action', kind: 'switch', index: i },
            message.pending || i === message.active || message.mine[i].hp === 0
        );
    }
}
