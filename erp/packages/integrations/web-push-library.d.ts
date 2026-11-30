declare module 'web-push' {
  export interface PushSubscription {endpoint:string;keys:{p256dh:string;auth:string}}
  export interface VapidDetails {subject:string;publicKey:string;privateKey:string}
  const webpush:{
    encrypt(publicKey:string,auth:string,payload:string|Buffer,encoding:'aes128gcm'):{localPublicKey:Buffer;salt:string;cipherText:Buffer};
    generateVAPIDKeys():{publicKey:string;privateKey:string};
    generateRequestDetails(subscription:PushSubscription,payload:string,options:{vapidDetails:VapidDetails;TTL:number;contentEncoding:'aes128gcm';urgency:'normal';topic:string}):{endpoint:string;method:string;headers:Record<string,string|number>;body:Buffer};
  };
  export default webpush;
}
