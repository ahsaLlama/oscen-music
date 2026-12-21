// js/home.js: homepage behaviour: the playable piano keys and the live price/booking panel.
// Runs after the page loads. Needs no login; nav.js (loaded separately) handles who is signed in.
// Keys: 14 white keys with black keys between them; each plays a tone when pressed.
const keys=document.getElementById('keys'),W=14,blackAfter=[0,1,3,4,5,7,8,10,11,12];
const notes=[261.6,293.7,329.6,349.2,392,440,493.9];
let ctx;function play(f){try{ctx=ctx||new (window.AudioContext||window.webkitAudioContext)();const o=ctx.createOscillator(),g=ctx.createGain();
o.type='triangle';o.frequency.value=f;g.gain.setValueAtTime(.25,ctx.currentTime);g.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+1.2);
o.connect(g).connect(ctx.destination);o.start();o.stop(ctx.currentTime+1.2)}catch(e){}}
for(let i=0;i<W;i++){const b=document.createElement('button');b.className='key';b.setAttribute('aria-label','Piano key '+(i+1));
const f=notes[i%7]*(i>=7?2:1);b.onclick=()=>play(f);keys.appendChild(b)}
blackAfter.forEach(i=>{const b=document.createElement('button');b.className='key black';b.setAttribute('aria-label','Sharp key');
b.style.left=`calc(max(20px,(100% - 1000px)/2) + (100% - 2*max(20px,(100% - 1000px)/2))*${(i+1)/W} - 1.9%)`;
b.onclick=()=>play(notes[i%7]*(i>=7?2:1)*1.06);keys.appendChild(b)});
// Booking panel: Piano has no online price, so online is disabled for it (matches the database).
const lesson=document.getElementById('lesson'),price=document.getElementById('price'),onl=document.querySelector('#onl input'),home=document.querySelector('input[value=home]');
function update(){const piano=lesson.value==='Piano';onl.disabled=piano;if(piano)home.checked=true;
document.getElementById('note').textContent=piano?'Piano lessons are currently at-home only.':'Log in or create a free account to pay and confirm.';
price.textContent=onl.checked?'£10':'£15'}
lesson.onchange=update;document.querySelectorAll('input[name=mode]').forEach(r=>r.onchange=update);update();
// Send the visitor to booking.html with their choices in the address, e.g. booking.html?lesson=Theory&mode=online
// (the booking page will read these to pre-fill its form).
const goBook = document.getElementById('goBook');
function updateLink(){ goBook.href = 'booking.html?lesson=' + encodeURIComponent(lesson.value) + '&mode=' + (onl.checked ? 'online' : 'home'); }
lesson.addEventListener('change', updateLink);
document.querySelectorAll('input[name=mode]').forEach(r => r.addEventListener('change', updateLink));
updateLink();

