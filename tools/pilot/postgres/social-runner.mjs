import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const api=fileURLToPath(new URL('../../../backend/apps/api/',import.meta.url))

export function buildSocial(root) {
  const exe=join(root,process.platform==='win32'?'social.test.exe':'social.test')
  const keep=/^(path|pathext|systemroot|windir|comspec|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|gopath|gomodcache|gocache|cc|cxx)$/i
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>keep.test(k)))
  execFileSync('go',['test','-c','-mod=readonly','-o',exe,'./internal/socialwrite'],{
    cwd:api,stdio:'ignore',windowsHide:true,timeout:120_000,
    env:{...env,GOWORK:'off',GOENV:'off',GOTOOLCHAIN:'local',GOPROXY:'off'},
  })
  return function run({user,password},token,expected,request,concurrent=false) {
    return new Promise((resolve,reject)=>{
      const fail=()=>reject(Error('social exercise failed'))
      const child=execFile(exe,['-test.run=^TestSocialHandoff$','-test.timeout=16s'],{
        cwd:root,env:{SWAN_SOCIAL_EXERCISE:'1',...process.platform==='win32'&&{SystemRoot:process.env.SystemRoot}},
        windowsHide:true,timeout:18_000,encoding:'utf8',maxBuffer:256*1024,
      },(error,output,stderr)=>{
        if (error || stderr) return fail()
        try {
          const match=/^SOCIAL ([^\r\n]+)\r?\nPASS\r?\n$/.exec(output)
          const results=JSON.parse(match[1])
          assert(Array.isArray(results)&&results.length===(concurrent?2:1))
          resolve(results)
        } catch {fail()}
      })
      child.stdin.on('error',fail)
      child.stdin.end(JSON.stringify({User:user,Secret:password,Token:token,Expected:expected,Request:request,Concurrent:concurrent}))
    })
  }
}
