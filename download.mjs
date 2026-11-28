const DRIVE_FILES_API='https://www.googleapis.com/drive/v3/files';

export async function downloadBook(fileId,getToken,download=fetch){
 if(typeof fileId!=='string'||!fileId||/[\s/\\]/.test(fileId)){
  throw Error('ファイルの指定が正しくありません。本棚を更新してもう一度開いてください。（本文取得 D01）');
 }
 const accessToken=await getToken();
 const url=`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`;
 let response;
 try{
  response=await download(url,{headers:{Authorization:`Bearer ${accessToken}`},cache:'no-store'});
 }catch{
  throw Error('本文の通信に失敗しました。接続を確認して、もう一度開いてください。（本文取得 D03）');
 }
 if(!response.ok){
  if(response.status===401)throw Error('Googleへの接続が切れました。設定からログインし直してください。（本文取得 D04・401）');
  if(response.status===403)throw Error('読み取りが許可されていません。Google Driveの権限を確認してください。（本文取得 D04・403）');
  if(response.status===404)throw Error('ファイルが見つかりません。移動・削除されていないか確認してください。（本文取得 D04・404）');
  if(response.status===429)throw Error('Google Driveへのアクセスが混み合っています。少し待って更新してください。（本文取得 D04・429）');
  throw Error(`本文を読み込めませんでした。もう一度本を開いてください。（本文取得 D04・${response.status}）`);
 }
 return response.arrayBuffer();
}
