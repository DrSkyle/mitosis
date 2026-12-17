// A smoke test that runs inside a hidden, sandboxed copy of the app.
// It fills every field with a sample value, clicks every button, and reports
// what threw. It runs in a separate iframe so the preview the person is
// looking at is never touched. Only classic scripts run; nothing leaves the sandbox
// except one postMessage with counts and short error strings.

export interface SmokeResult {
  agentId: number;
  clicked: number;
  filled: number;
  errors: string[];
  dead: string[];
}

export function injectSmokeTest(html: string, agentId: number): string {
  const script = `<script>(function(){var id=${agentId};var errs=[];var dead=[];var clicked=0,filled=0;
window.addEventListener("error",function(e){errs.push(String(e.message||"error").slice(0,140));});
window.addEventListener("unhandledrejection",function(e){errs.push(String((e.reason&&e.reason.message)||e.reason||"rejection").slice(0,140));});
var oe=console.error;console.error=function(){errs.push(Array.prototype.slice.call(arguments).join(" ").slice(0,140));try{oe.apply(console,arguments)}catch(_){}};
try{window.alert=function(){};window.confirm=function(){return true};window.prompt=function(){return "Test"};window.open=function(){return null};}catch(_){}
function fire(el,t){try{el.dispatchEvent(new Event(t,{bubbles:true}))}catch(_){}}
function fill(){var els=document.querySelectorAll("input,textarea,select");for(var i=0;i<els.length&&i<30;i++){var el=els[i];try{
if(el.disabled||el.type==="hidden"||el.type==="file")continue;
if(el.tagName==="SELECT"){if(el.options.length>1)el.selectedIndex=1;}
else if(el.type==="checkbox"||el.type==="radio"){el.checked=true;}
else if(el.type==="number"||el.type==="range"){el.value=el.min&&Number(el.min)>5?el.min:"5";}
else if(el.type==="date"){el.value=new Date().toISOString().slice(0,10);}
else if(el.type==="time"){el.value="09:30";}
else if(el.type==="email"){el.value="test@example.com";}
else if(el.type==="color"||el.type==="button"||el.type==="submit"){continue;}
else{el.value="Sample entry";}
fire(el,"input");fire(el,"change");filled++;}catch(e){errs.push("fill: "+String(e&&e.message).slice(0,100));}}}
function label(el){return String(el.innerText||el.value||el.getAttribute("aria-label")||el.id||el.tagName).replace(/\\s+/g," ").trim().slice(0,30);}
function run(){fill();var btns=[].slice.call(document.querySelectorAll("button,[role=button],input[type=button],input[type=submit],summary")).filter(function(b){return !b.disabled&&!(b.closest&&b.closest("a[href]"));}).slice(0,24);
var i=0;(function next(){if(i>=btns.length){setTimeout(done,150);return;}var b=btns[i++];var before=document.body?document.body.innerHTML.length:0;var ec=errs.length;var m=0;var o;try{o=new MutationObserver(function(){m++});o.observe(document.body,{childList:true,subtree:true,attributes:true,characterData:true});}catch(_){}
try{b.click();clicked++;}catch(e){errs.push("click "+label(b)+": "+String(e&&e.message).slice(0,100));}
setTimeout(function(){try{o&&o.disconnect()}catch(_){}if(errs.length===ec&&m===0&&(document.body?document.body.innerHTML.length:0)===before&&!/download|export|print|copy|save|share/i.test(label(b)))dead.push(label(b));next();},90);})();}
function done(){try{window.parent.postMessage({__mitosisSmoke:true,agentId:id,clicked:clicked,filled:filled,errors:errs.slice(0,6),dead:dead.slice(0,6)},"*");}catch(_){}}
window.addEventListener("load",function(){setTimeout(function(){try{run()}catch(e){errs.push("smoke: "+String(e&&e.message));done();}},500);});
setTimeout(done,9000);})();</script>`;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${script}</body>`) : `${html}${script}`;
}
