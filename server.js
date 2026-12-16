const express = require('express');
const http = require('http');
const fs = require('fs');
const { WebSocketServer } = require('ws');
const app = express();
app.use(express.static('public'));
const server = http.createServer(app);
const websocket = new WebSocketServer({server});
let accounts = JSON.parse(fs.readFileSync('accounts.json'));
let waiting = null;
let games = [];
const monsters = [
    {name:'Charmander',type:'Fire',speed:12},
    {name:'Squirtle',type:'Water',speed:10},
    {name:'Bulbasaur',type:'Grass',speed:11}
];
function save(a) {
    fs.writeFileSync('account_' + a.id + '.json', JSON.stringify(a,null,4));
}
function load(id) { return JSON.parse(fs.readFileSync('account_' + id + '.json')); }
function send(s,data) { if(s && s.readyState === 1) s.send(JSON.stringify(data)); }
function account(s) { return load(s.id); }
function team(a) {
    let order = [a.starter];
    for(let i=0;i<3;i++) if(i!==a.starter) order.push(i);
    return order.map(i=>({name:monsters[i].name,type:monsters[i].type,speed:monsters[i].speed,hp:100,pp:[10,8,6,4]}));
}
function view(s) {
    let a=account(s);
    let ranks=accounts.map(x=>load(x.id)).sort((a,b)=>b.wins-a.wins);
    send(s,{type:'account',account:a,rank:ranks.findIndex(x=>x.id===a.id)+1,leaders:ranks.map(x=>({username:x.username,wins:x.wins}))});
}
function state(g,events=[]) {
    for(let i=0;i<2;i++) send(g.sockets[i],{type:'battle',mine:g.teams[i],enemy:g.teams[1-i],active:g.active[i],other:g.active[1-i],pending:!!g.actions[i],events:events.map(e=>({...e,mine:e.side===i})),mode:g.mode,potions:g.potions[i]});
}
function finish(g,winner,reason) {
    if(g.done) return;
    g.done=true;
    if(winner!==-1 && g.sockets[winner]) {
        let a=account(g.sockets[winner]); a.wins++; a.coins+=20; save(a);
    }
    for(let i=0;i<2;i++) {
        let s=g.sockets[i];
        if(s) {s.game=null; send(s,{type:'end',message:winner===-1?reason:(i===winner?'You win! +20 coins':'You lose!')+' '+reason}); view(s);}
    }
    games=games.filter(x=>x!==g);
}
function start(s,t) {
    let a=account(s), b=t?account(t):{starter:Math.floor(Math.random()*3),potions:1};
    let g={sockets:[s,t],teams:[team(a),team(b)],active:[0,0],actions:[null,null],potions:[a.potions,b.potions],mode:t?'PvP':'Computer',done:false};
    s.game=g; if(t)t.game=g; games.push(g); state(g);
}
function valid(g,i,a) {
    let m=g.teams[i][g.active[i]];
    if(a.kind==='switch') return Number.isInteger(a.index)&&a.index>=0&&a.index<3&&a.index!==g.active[i]&&g.teams[i][a.index].hp>0;
    if(m.hp<=0)return false;
    if(a.kind==='item')return g.potions[i]>0&&m.hp<100;
    return a.kind==='attack'&&Number.isInteger(a.index)&&a.index>=0&&a.index<4&&m.pp[a.index]>0;
}
function computer(g) {
    let m=g.teams[1][g.active[1]], choices=[];
    for(let i=0;i<4;i++)if(m.pp[i]>0)choices.push({kind:'attack',index:i});
    if(g.potions[1]>0&&m.hp<50)choices.push({kind:'item'});
    for(let i=0;i<3;i++)if(i!==g.active[1]&&g.teams[1][i].hp>0)choices.push({kind:'switch',index:i});
    return choices[Math.floor(Math.random()*choices.length)] || {kind:'exhausted'};
}
function resolve(g) {
    let events=[];
    let first=g.teams[0][g.active[0]].speed>=g.teams[1][g.active[1]].speed?0:1;
    let order=[first,1-first];
    // Switching and items happen before attacks.
    order.sort((i,j)=>(g.actions[i].kind==='attack')-(g.actions[j].kind==='attack'));
    for(let i of order) {
        let a=g.actions[i], m=g.teams[i][g.active[i]], enemy=g.teams[1-i][g.active[1-i]];
        if(m.hp<=0)continue;
        if(a.kind==='exhausted'){m.hp=0;continue;}
        if(a.kind==='switch'){g.active[i]=a.index;events.push({side:i,kind:'switch',text:'Switched monster'});}
        else if(a.kind==='item'){
            if(g.sockets[i]){let acc=account(g.sockets[i]);acc.potions--;save(acc);}
            g.potions[i]--;m.hp=Math.min(100,m.hp+40);events.push({side:i,kind:'item',text:m.name+' healed'});
        }else{
            m.pp[a.index]--;let power=[15,20,25,30][a.index];
            let beats={Fire:'Grass',Grass:'Water',Water:'Fire'};
            let damage=power;
            if(beats[m.type]===enemy.type)damage*=2;
            else if(beats[enemy.type]===m.type)damage/=2;
            enemy.hp=Math.max(0,enemy.hp-Math.ceil(damage));
            events.push({side:i,kind:'attack',text:m.name+' dealt '+Math.ceil(damage)+' damage',faint:enemy.hp===0});
        }
    }
    g.actions=[null,null];
    for(let i=0;i<2;i++)if(g.teams[i][g.active[i]].hp===0){
        let next=g.teams[i].findIndex(m=>m.hp>0);
        if(next===-1){state(g,events);finish(g,1-i,'');return;}
        g.active[i]=next;
    }
    state(g,events);
}
function leave(s,disconnected) {
    if(waiting===s)waiting=null;
    if(s.game){let g=s.game;finish(g,disconnected||g.mode==='Computer'?-1:1-g.sockets.indexOf(s),disconnected?'Battle disconnected. No wins or losses.':'Battle left.');}
}
websocket.on('connection',s=>{
    s.alive=true;
    s.on('pong',()=>s.alive=true);
    s.on('message',raw=>{
        try {
            let m=JSON.parse(raw);
            if(m.type==='create'||m.type==='login'){
                if(s.id)return;
                if(m.type==='create'){
                    if(typeof m.username!=='string'||!m.username.trim()||typeof m.password!=='string'||!m.password.trim()||![0,1,2].includes(m.starter))throw Error('Complete all fields');
                    if(accounts.some(a=>a.username===m.username))throw Error('Username already exists');
                    let id=accounts.reduce((n,a)=>Math.max(n,a.id),0)+1;
                    save({id,username:m.username,starter:m.starter,wins:0,coins:0,potions:1,theme:false,ownsTheme:false});
                    accounts.push({id,username:m.username,password:m.password});fs.writeFileSync('accounts.json',JSON.stringify(accounts,null,4));
                }
                let a=accounts.find(a=>a.username===m.username&&a.password===m.password);
                if(!a)throw Error('Incorrect username or password');
                if([...websocket.clients].some(c=>c!==s&&c.id===a.id&&c.readyState===1))throw Error('Account already logged in');
                s.id=a.id;send(s,{type:'login'});view(s);return;
            }
            if(!s.id)throw Error('Log in first');
            if(m.type==='logout'){save(account(s));leave(s,false);s.id=null;send(s,{type:'logout'});}
            else if(m.type==='menu'){leave(s,false);send(s,{type:'menu'});view(s);}
            else if(m.type==='view')view(s);
            else if(m.type==='play'){
                if(s.game||waiting===s)throw Error('Already playing or waiting');
                if(m.mode==='Computer')start(s,null);
                else if(waiting&&waiting.readyState===1){let t=waiting;waiting=null;start(t,s);}
                else {waiting=s;send(s,{type:'waiting'});}
            }else if(m.type==='action'){
                let g=s.game;if(!g||g.done)return;let i=g.sockets.indexOf(s);
                if(g.actions[i]||!valid(g,i,m))throw Error('Invalid action');
                g.actions[i]=m;
                if(g.mode==='Computer')g.actions[1]=computer(g);
                if(g.actions[0]&&g.actions[1])resolve(g);else state(g);
            }else if(m.type==='buy'||m.type==='theme'){
                if(s.game)throw Error('Finish battle first');let a=account(s);
                if(m.type==='theme'){if(!a.ownsTheme)throw Error('Buy theme first');a.theme=!a.theme;}
                else if(m.item==='potion'){if(a.coins<10)throw Error('Not enough coins');a.coins-=10;a.potions++;}
                else if(m.item==='theme'){if(a.ownsTheme)throw Error('Already owned');if(a.coins<40)throw Error('Not enough coins');a.coins-=40;a.ownsTheme=true;}
                else throw Error('Unknown item');save(a);view(s);
            }
        }catch(e){send(s,{type:'error',message:e.message});}
    });
    s.on('close',()=>leave(s,true));
});
setInterval(()=>{websocket.clients.forEach(s=>{if(!s.alive){s.terminate();return;}s.alive=false;s.ping();});},5000);
server.listen(process.env.PORT || 3000);
