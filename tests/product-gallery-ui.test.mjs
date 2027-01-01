import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../product-photo-viewer.js',import.meta.url),'utf8');

function harness({size=3, supportDialog=true}={}) {
  const urls=Array.from({length:size},(_,i)=>'https://www.dragemor-pottery.de/api/products?image=1&id=produkt-test'+(i?'&photo='+(i+1):''));
  const nodes=new Map();
  function makeNode(properties={}) {
    return {hidden:true,src:'',href:'',attrs:{},events:{},focused:false,...properties,
      addEventListener(type,fn){this.events[type]=fn;},
      fire(type,event={}){this.events[type]?.({button:0,preventDefault(){this.prevented=true;},...event});},
      setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},
      focus(){this.focused=true;}};
  }
  const main=makeNode({src:urls[0]});
  const link=makeNode({href:urls[0],querySelector:()=>main});
  nodes.set('dp-full-photo-link',link);
  for(const id of ['dp-photo-stage','dp-photo-prev','dp-photo-next','dp-photo-count','dp-full-image','dp-full-prev','dp-full-next','dp-full-count','dp-full-close']) nodes.set(id,makeNode());
  const dialog=makeNode({open:false});
  if(supportDialog)dialog.showModal=function(){this.open=true;};
  dialog.close=function(){this.open=false;this.fire('close');};
  nodes.set('dp-full-photo',dialog);
  const thumbs=size>1?urls.map(href=>makeNode({href})):[];
  const body={style:{overflow:'auto'}};
  vm.runInNewContext(source,{document:{getElementById:id=>nodes.get(id),querySelectorAll:()=>thumbs,body}});
  return {urls,node:id=>nodes.get(id),main,link,dialog,thumbs,body};
}

test('inline navigation, thumbnails, wrapping and modified clicks stay synchronized',()=>{
  const h=harness();
  assert.equal(h.node('dp-photo-next').hidden,false);
  h.node('dp-photo-prev').fire('click');
  assert.equal(h.main.src,h.urls[2]);
  assert.equal(h.link.href,h.urls[2]);
  assert.equal(h.node('dp-photo-count').textContent,'Foto 3 von 3 · ');
  assert.equal(h.thumbs[2].attrs['aria-current'],'true');
  h.thumbs[0].fire('click',{ctrlKey:true});
  assert.equal(h.main.src,h.urls[2]);
  h.thumbs[0].fire('click');
  assert.equal(h.main.src,h.urls[0]);
  assert.equal(h.thumbs[2].attrs['aria-current'],undefined);
  h.node('dp-photo-stage').fire('keydown',{key:'ArrowRight'});
  assert.equal(h.main.src,h.urls[1]);
});

test('zoom opens selected photo, swipe/keyboard synchronize, close restores focus and scroll',()=>{
  const h=harness();
  h.thumbs[1].fire('click');
  h.link.fire('click');
  assert.equal(h.dialog.open,true);
  assert.equal(h.node('dp-full-image').src,h.urls[1]);
  assert.equal(h.body.style.overflow,'hidden');
  h.node('dp-full-image').fire('touchstart',{touches:[{clientX:200,clientY:100}]});
  h.node('dp-full-image').fire('touchend',{changedTouches:[{clientX:100,clientY:100}]});
  assert.equal(h.node('dp-full-image').src,h.urls[2]);
  h.dialog.fire('keydown',{key:'ArrowRight'});
  assert.equal(h.node('dp-full-image').src,h.urls[0]);
  assert.equal(h.main.src,h.urls[0]);
  h.node('dp-full-close').fire('click');
  assert.equal(h.dialog.open,false);
  assert.equal(h.body.style.overflow,'auto');
  assert.equal(h.link.focused,true);
});

test('single photo and lack of dialog support keep navigation unobtrusive and accessible',()=>{
  const single=harness({size:1});
  assert.equal(single.node('dp-photo-next').hidden,true);
  single.link.fire('click');
  assert.equal(single.dialog.open,true);
  assert.equal(single.node('dp-full-next').hidden,true);
  const fallback=harness({supportDialog:false});
  fallback.node('dp-photo-next').fire('click');
  assert.equal(fallback.main.src,fallback.urls[1]);
  assert.equal(fallback.link.href,fallback.urls[1]);
  assert.equal(fallback.link.events.click,undefined);
});
