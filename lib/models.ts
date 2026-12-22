export type KazamaModel={id:string;name:string;priceIdr:number;providerCostIdr:number;input:"r2v"|"motion-control"|"upscale";durationSeconds:number;internalResolution:"480p"|"720p"|"source";maxImages:number;maxVideos:number;};
export const KAZAMA_MODELS:readonly KazamaModel[]=[
{id:"wan3_ref_720p_30s",name:"WAN 3.0 R2V · 30 detik",priceIdr:10000,providerCostIdr:5500,input:"r2v",durationSeconds:30,internalResolution:"720p",maxImages:9,maxVideos:5},
{id:"kling4_ref_720p_15s",name:"KLING 4 R2V · 15 detik",priceIdr:7000,providerCostIdr:4500,input:"r2v",durationSeconds:15,internalResolution:"720p",maxImages:10,maxVideos:5},
{id:"happywan_ref_720p_30s",name:"Seedance 2.5 R2V · 30 detik · Detail",priceIdr:15000,providerCostIdr:9500,input:"r2v",durationSeconds:30,internalResolution:"720p",maxImages:50,maxVideos:0},
{id:"happywan_ref_480p_30s",name:"Seedance 2.5 R2V · 30 detik · Hemat",priceIdr:12000,providerCostIdr:7000,input:"r2v",durationSeconds:30,internalResolution:"480p",maxImages:50,maxVideos:0},
{id:"happywan_ref_720p_45s",name:"HappyWan R2V · 45 detik · Detail",priceIdr:15000,providerCostIdr:10000,input:"r2v",durationSeconds:45,internalResolution:"720p",maxImages:50,maxVideos:0},
{id:"happywan_ref_480p_45s",name:"HappyWan R2V · 45 detik · Hemat",priceIdr:13000,providerCostIdr:8000,input:"r2v",durationSeconds:45,internalResolution:"480p",maxImages:50,maxVideos:0},
{id:"happywan_480p_25s",name:"Happy WAN · 25 detik",priceIdr:5000,providerCostIdr:2500,input:"r2v",durationSeconds:25,internalResolution:"480p",maxImages:10,maxVideos:0},
{id:"sd26_720p_30s",name:"Seedance 2.6 · 30 detik",priceIdr:18000,providerCostIdr:10000,input:"r2v",durationSeconds:30,internalResolution:"720p",maxImages:10,maxVideos:0},
{id:"kling_30_std",name:"Motion Control 3.0 · 30 detik",priceIdr:3000,providerCostIdr:2000,input:"motion-control",durationSeconds:30,internalResolution:"source",maxImages:1,maxVideos:1},
{id:"upscale_video",name:"Upscale Video",priceIdr:3000,providerCostIdr:2000,input:"upscale",durationSeconds:30,internalResolution:"source",maxImages:0,maxVideos:1}
] as const;
export function getKazamaModel(id:string){return KAZAMA_MODELS.find(model=>model.id===id)??null;}
