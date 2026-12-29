"use strict";

(() => {
  function client(projectUrl,key,fetcher=fetch) {
    const url=new URL(projectUrl.trim());
    if (url.origin!=="https://rpjlhcbxtajvnatjzbfu.supabase.co" || url.pathname!=="/" || url.search || url.hash || url.username || url.password) {
      throw new Error("请使用已确认的 Supabase Project URL。");
    }
    if (!/^sb_publishable_[\w-]{10,}$/.test(key)) throw new Error("请输入以 sb_publishable_ 开头的公开连接 key。");
    let accessToken="";
    async function request(path,body) {
      const headers={apikey:key,"Content-Type":"application/json"};
      if (accessToken) headers.Authorization="Bearer "+accessToken;
      const response = await fetcher(url.origin+path,{
        method:"POST",headers,body:JSON.stringify(body),cache:"no-store",redirect:"error"
      });
      let data;
      try { data=await response.json(); } catch { data=null; }
      if (!response.ok) {
        const error = new Error(
          data?.code==="40001" ? "云端已有更新。请重新读取云端版本，再决定是否保存。" :
          response.status===401 ? "登录失败或登录已过期，请重新登录。" :
          response.status===403 ? "此账号没有听歌档案管理权限。" :
          response.status===404 ? "找不到导入接口，请先完成数据库设置。" :
          "Supabase 请求失败（"+response.status+"）。"
        );
        error.status=response.status;
        error.code=data?.code;
        throw error;
      }
      return data;
    }
    return {
      async signIn(email,password) {
        const data=await request("/auth/v1/token?grant_type=password",{email,password});
        if (!data?.access_token) throw new Error("未取得登录会话。");
        accessToken=data.access_token;
      },
      read(revision) {
        return request("/rest/v1/rpc/listening_archive_read",revision?{p_revision:revision}:{});
      },
      save(archive,revision) {
        return request("/rest/v1/rpc/listening_archive_save",{p_archive:archive,p_expected_revision:revision});
      },
      publish(data,revision) {
        return request("/rest/v1/rpc/listening_public_publish",{p_data:data,p_expected_revision:revision});
      },
      readPublic() {
        return request("/rest/v1/rpc/listening_public_read",{});
      },
      requestUpdate() {
        return request("/functions/v1/listening-update",{});
      },
      syncStatus() {
        return request("/rest/v1/rpc/listening_sync_status",{});
      },
      async signOut() {
        try { if (accessToken) await request("/auth/v1/logout?scope=local",{}); }
        finally { accessToken=""; }
      }
    };
  }
  globalThis.StagingBackend={client};
})();
