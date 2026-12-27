const http=require("http"),fs=require("fs"),path=require("path");
const ROOT=path.resolve(__dirname,"..");
const PORT=8787;
const T={".html":"text/html;charset=utf-8",".js":"text/javascript;charset=utf-8",".css":"text/css",".json":"application/json",".md":"text/plain"};
http.createServer((q,s)=>{
  let u=decodeURIComponent((q.url||"/").split("?")[0]); if(u==="/") u="/index.html";
  const f=path.normalize(path.join(ROOT,u));
  if(!f.startsWith(ROOT)){s.writeHead(403);return s.end()}
  fs.readFile(f,(e,b)=>{ if(e){s.writeHead(404);return s.end("missing")}
    s.writeHead(200,{"Content-Type":T[path.extname(f)]||"application/octet-stream","Cache-Control":"no-store"}); s.end(b);});
}).listen(PORT,"127.0.0.1",()=>console.log("http://127.0.0.1:"+PORT));
