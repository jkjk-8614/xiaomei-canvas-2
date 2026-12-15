// Local, independently drawn example. Each plane has the same registration as a real job.
export function layerExample(){
  const canvas=document.createElement('canvas')
  canvas.width=900
  canvas.height=1120
  const ctx=canvas.getContext('2d')!
  const layers:string[]=[]
  function finish(){
    layers.push(canvas.toDataURL('image/png'))
    ctx.clearRect(0,0,900,1120)
  }
  function shape(color:string,path:string){
    ctx.fillStyle=color
    ctx.fill(new Path2D(path))
  }
  function disc(color:string,x:number,y:number,r:number){
    ctx.fillStyle=color
    ctx.beginPath()
    ctx.arc(x,y,r,0,Math.PI*2)
    ctx.fill()
  }
  const sky=ctx.createLinearGradient(0,0,0,820)
  sky.addColorStop(0,'#153f5c')
  sky.addColorStop(.45,'#5897a8')
  sky.addColorStop(1,'#f5daa1')
  ctx.fillStyle=sky
  ctx.fillRect(0,0,900,1120)
  disc('#fff0ba',598,445,159)
  shape('#7b9ca0','M0 625L90 572 148 592 325 449 398 527 524 466 687 563 800 450 900 490V1120H0Z')
  shape('#f9e8c8','M217 537L325 449 398 527 348 506 357 533 310 490 288 514 280 498Z M710 543L800 450 899 490 807 478 834 506 788 481Z')
  shape('#36687a','M0 527L304 697 485 612 543 627 694 543 798 610 900 560V1120H0Z')
  shape('#1c4a5e','M0 711Q314 907 900 601V1120H0Z')
  shape('#102f44','M0 898Q455 791 900 1010V1120H0Z')
  for(let i=0;i<65;i++){
    const x=i*14,y=881-45*Math.cos(x/275),h=30+(i*47)%100
    ctx.save()
    ctx.translate(x,y)
    ctx.scale(h/100,h/100)
    shape('#102f44','M0 -90L-15 -48H-9L-23 -15H-12L-28 26H28L12 -15H23L9 -48H15Z')
    ctx.restore()
  }
  finish()
  shape('#112d3b','M0 647L900 296V301L0 652Z M0 671L900 320V322L0 673Z')
  shape('#112d3b','M390 486L499 443 505 457 462 474V577H448V478L395 498Z')
  disc('#122a38',404,478,12)
  disc('#122a38',486,446,12)
  ctx.fillStyle='#df5135'
  ctx.beginPath()
  ctx.roundRect(293,565,322,245,52)
  ctx.fill()
  shape('#ffb15e','M303 583H604Q590 558 559 558H351Q315 558 303 583Z')
  for(let i=0;i<3;i++){
    const x=309+i*99
    ctx.fillStyle='#133448'
    ctx.beginPath()
    ctx.roundRect(x,602,91,107,12)
    ctx.fill()
    shape('#305566','M'+(x+8)+' 610h62l-62 67Z')
  }
  ctx.fillStyle='#fff2d0'
  ctx.fillRect(293,726,322,8)
  ctx.font='bold 34px Arial'
  ctx.fillText('07',433,783)
  finish()
  ctx.fillStyle='#ffefcb'
  ctx.textAlign='center'
  ctx.font='bold 24px Arial'
  ctx.letterSpacing='8px'
  ctx.fillText('ALPINE  JOURNEYS',450,115)
  ctx.fillText('46° 31′ N    /    12° 03′ E',450,1042)
  finish()
  ctx.font='bold 135px Georgia'
  ctx.letterSpacing='-4px'
  ctx.fillText('Dolomiti',450,258)
  finish()
  return layers
}
