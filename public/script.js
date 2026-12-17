let url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
let websocket;
let loggedIn = false;
let data;
let page = 'login';
let pages = ['login','create','menu','leaders','details','inventory','store','battle'];
function el(id) { return document.getElementById(id); }
function show(name) {
    page=name;
    for(let p of pages) el(p).hidden=p!==name;
    el('navigation').hidden=!loggedIn;
    el('message').textContent='';
}
function connect() {
    websocket = new WebSocket(url);
    websocket.onmessage = event => receive(JSON.parse(event.data));
    websocket.onclose = () => {
        if(loggedIn){show('menu');el('message').textContent='Disconnected. Reconnect to continue; no battle result recorded.';}
        setTimeout(connect,1500);
    };
    websocket.onopen = () => {
        if(loggedIn && credentials)send(credentials);
    };
}
let credentials=null;
connect();
function send(message) {
    if(websocket.readyState!==WebSocket.OPEN){alert('Not connected. Please try again.');return false;}
    websocket.send(JSON.stringify(message));return true;
}
el('remember').checked=localStorage.getItem('remember')==='true';
if(el('remember').checked)el('username').value=localStorage.getItem('username')||'';
function remember(){localStorage.setItem('remember',el('remember').checked);if(el('remember').checked)localStorage.setItem('username',el('username').value);else localStorage.removeItem('username');}
el('remember').onchange=remember;
el('username').oninput=remember;
function login(){remember();credentials={type:'login',username:el('username').value,password:el('password').value};send(credentials);}
function create(){let username=el('newUser').value,password=el('newPass').value,starter=el('starter').value;if(!username.trim()||!password.trim()||starter===''){alert('Complete all fields');return;}credentials={type:'login',username,password};send({type:'create',username,password,starter:Number(starter)});}
function goMenu(){send({type:'menu'});}
function logout(){send({type:'logout'});}
function openPage(name){show(name);send({type:'view'});}
function play(mode){send({type:'play',mode});}
function buy(item){send({type:'buy',item});}
function receive(m){
    if(m.type==='error'){alert(m.message);return;}
    if(m.type==='login'){loggedIn=true;show('menu');}
    if(m.type==='logout'){loggedIn=false;credentials=null;el('password').value='';el('username').value=el('remember').checked?localStorage.getItem('username')||'':'';show('login');}
    if(m.type==='menu')show('menu');
    if(m.type==='waiting'){show('battle');el('mode').textContent='Waiting for another player...';el('arena').hidden=true;el('actions').replaceChildren();el('switches').replaceChildren();el('battleLog').textContent='';}
    if(m.type==='account'){
        data=m.account;
        el('info').textContent='Username: '+data.username+' | Wins: '+data.wins+' | Rank: '+m.rank+' | Coins: '+data.coins+' | Starter: '+['Charmander','Squirtle','Bulbasaur'][data.starter];
        el('items').textContent='Charmander, Squirtle, Bulbasaur | Potions: '+data.potions+' | Night theme: '+(data.ownsTheme?(data.theme?'On':'Off'):'Not owned');
        el('toggle').disabled=!data.ownsTheme;
        el('balance').textContent='Coins: '+data.coins;
        el('arena').classList.toggle('night',data.theme);
        let table=el('ranking');table.replaceChildren();let row=table.insertRow();for(let label of ['Rank','Username','Wins']){let th=document.createElement('th');th.textContent=label;row.appendChild(th);}
        for(let i=0;i<m.leaders.length;i++){let r=table.insertRow();for(let value of [i+1,m.leaders[i].username,m.leaders[i].wins])r.insertCell().textContent=value;}
    }
    if(m.type==='battle')renderBattle(m);
    if(m.type==='end'){el('actions').replaceChildren();el('switches').replaceChildren();el('battleLog').textContent=m.message;el('message').textContent=m.message;}
}
function button(parent,label,action,disabled){let b=document.createElement('button');b.textContent=label;b.onclick=()=>send(action);b.disabled=disabled;el(parent).appendChild(b);}
function animate(id,cls){let node=el(id);node.classList.remove(cls);void node.offsetWidth;node.classList.add(cls);setTimeout(()=>node.classList.remove(cls),500);}
function renderBattle(m){
    if(page!=='battle')show('battle');el('arena').hidden=false;el('mode').textContent=m.mode+' Battle';
    let a=m.mine[m.active],b=m.enemy[m.other];let sprites={Fire:'🦎',Water:'🐢',Grass:'🌱'};
    el('myName').textContent=a.name+' ('+a.type+') HP '+a.hp+'/100';el('enemyName').textContent=b.name+' ('+b.type+') HP '+b.hp+'/100';
    el('mySprite').textContent=sprites[a.type];el('enemySprite').textContent=sprites[b.type];el('myHP').style.width=a.hp+'%';el('enemyHP').style.width=b.hp+'%';
    el('battleLog').textContent=m.pending?'Waiting for opponent...':m.events.map(e=>e.text).join(' | ');
    for(let e of m.events){if(e.kind==='attack'){let mine=e.mine;animate(mine?'mySprite':'enemySprite',mine?'attackRight':'attackLeft');if(e.faint)animate(mine?'enemySprite':'mySprite','faint');}}
    el('actions').replaceChildren();el('switches').replaceChildren();
    let names={Fire:['Ember','Flame Wheel','Fire Fang','Flamethrower'],Water:['Bubble','Water Gun','Aqua Jet','Water Pulse'],Grass:['Absorb','Vine Whip','Razor Leaf','Energy Ball']};
    for(let i=0;i<4;i++)button('actions',names[a.type][i]+' PP '+a.pp[i],{type:'action',kind:'attack',index:i},m.pending||a.pp[i]===0);
    button('actions','Potion ('+m.potions+')',{type:'action',kind:'item'},m.pending||m.potions===0||a.hp===100);
    for(let i=0;i<3;i++)button('switches','Switch: '+m.mine[i].name+' HP '+m.mine[i].hp,{type:'action',kind:'switch',index:i},m.pending||i===m.active||m.mine[i].hp===0);
}
