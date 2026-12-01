/* On-device photo-to-HEX detection: no uploads, extra APIs or stored images. */
(function(){
  "use strict";
  async function fromFile(file){
    if(!file || !/^image\/(?:png|jpeg|webp)$/.test(file.type))throw Error("Choose a JPEG, PNG or WebP image.");
    if(file.size > 10*1024*1024)throw Error("Use a photo smaller than 10 MB.");
    const image=await createImageBitmap(file);
    try{
      const canvas=document.createElement("canvas");canvas.width=96;canvas.height=96;
      const ctx=canvas.getContext("2d",{willReadFrequently:true});
      if(!ctx)throw Error("Your browser cannot read this photo.");
      ctx.drawImage(image,0,0,96,96);
      const pixels=ctx.getImageData(0,0,96,96).data;
      const scores=new Map();let fallback=null, fallbackDistance=Infinity;
      for(let y=6;y<90;y+=2)for(let x=6;x<90;x+=2){
        const i=(y*96+x)*4,r=pixels[i],g=pixels[i+1],b=pixels[i+2],a=pixels[i+3];
        if(a<230)continue;
        const distance=Math.hypot(x-48,y-48);
        if(distance<fallbackDistance){fallbackDistance=distance;fallback=[r,g,b];}
        if(distance>40)continue; // Avoid the studio-background corners.
        const brightness=(r+g+b)/3,range=Math.max(r,g,b)-Math.min(r,g,b);
        if(brightness>235 && range<15)continue; // White studio background.
        const key=[r,g,b].map(channel=>Math.min(255,Math.floor(channel/16)*16+8)).join(",");
        const score=(scores.get(key)||{score:0,r:0,g:0,b:0});
        const weight=1+(40-distance)/40+(range/255)*0.25;
        score.score+=weight;score.r+=r*weight;score.g+=g*weight;score.b+=b*weight;
        scores.set(key,score);
      }
      const best=[...scores.values()].sort((a,b)=>b.score-a.score)[0];
      const rgb=best?[best.r/best.score,best.g/best.score,best.b/best.score]:fallback;
      if(!rgb)throw Error("No visible colour could be detected.");
      return "#"+rgb.map(v=>Math.min(255,Math.max(0,Math.round(v))).toString(16).padStart(2,"0")).join("").toUpperCase();
    }finally{image.close?.();}
  }
  window.AerlonColorDetect={fromFile};
})();