const measurements = new WeakMap<HTMLImageElement,number[]>()
export function measure(img:HTMLImageElement) {
  const known=measurements.get(img)
  if(known)return known
  const canvas=document.createElement('canvas')
  const w=canvas.width=img.naturalWidth, h=canvas.height=img.naturalHeight
  const ctx=canvas.getContext('2d')!
  ctx.drawImage(img,0,0)
  const pixels=ctx.getImageData(0,0,w,h).data
  let left=w,right=0,top=h,bottom=0
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    if(pixels[(y*w+x)*4+3]<10)continue
    left=Math.min(left,x);right=Math.max(right,x+1)
    top=Math.min(top,y);bottom=y+1
  }
  const rect=right>left?[left,top,right-left,bottom-top]:[0,0,w,h]
  measurements.set(img,rect)
  return rect
}
