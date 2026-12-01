"use strict";
// Resolve before the stylesheet/first paint. Store only a local appearance choice.
(()=>{
 const KEY="palworld-hub.theme";
 const root=document.documentElement;
 const media=typeof window.matchMedia==="function"?window.matchMedia("(prefers-color-scheme: dark)"):null;
 const normalize=value=>value==="light"||value==="dark"?value:"system";
 const read=()=>{try{return normalize(window.localStorage.getItem(KEY))}catch{return "system"}};
 let preference=read();
 function apply(){
  const resolved=preference==="system"?(media?.matches?"dark":"light"):preference;
  root.dataset.theme=resolved;
  root.dataset.themePreference=preference;
  root.style.colorScheme=resolved;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content",resolved==="dark"?"#0b1420":"#f3f7f9");
  const select=document.getElementById("themeSelect");
  if(select)select.value=preference;
 }
 function setPreference(value){
  preference=normalize(value);
  try{
   if(preference==="system")window.localStorage.removeItem(KEY);
   else window.localStorage.setItem(KEY,preference);
  }catch{/* A restricted browser can still change the theme for this page. */}
  apply();
 }
 apply();
 const onSystemChange=()=>{if(preference==="system")apply()};
 if(media?.addEventListener)media.addEventListener("change",onSystemChange);
 else if(media?.addListener)media.addListener(onSystemChange);
 window.addEventListener("storage",event=>{
  if(event.key===KEY||event.key===null){
   preference=event.key===null?"system":normalize(event.newValue);
   apply();
  }
 });
 document.addEventListener("DOMContentLoaded",()=>{
  const select=document.getElementById("themeSelect"),control=document.getElementById("themeControl");
  if(!select||!control)return;
  apply();
  select.addEventListener("change",()=>setPreference(select.value));
  control.hidden=false;
 },{once:true});
})();
