const $ = (id) => document.getElementById(id);

function escapeHtml(str){
  return (str||"")
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;");
}

function addMessage(role, text, sources){
  const wrap = document.createElement("div");
  wrap.className = `msg ${role}`;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.innerHTML = escapeHtml(text);

  if (sources && sources.length){
    const s = document.createElement("div");
    s.className = "sources";
    s.innerHTML = "<b>Fontes:</b><br>" + sources.map(x => `• ${escapeHtml(x.title || "fonte")} (${escapeHtml(x.ref || "")})`).join("<br>");
    bubble.appendChild(s);
  }

  wrap.appendChild(bubble);
  $("messages").appendChild(wrap);
  $("messages").scrollTop = $("messages").scrollHeight;
}

async function me(){
  const r = await fetch("/api/me");
  if(!r.ok){ window.location.href="/login.html"; return null; }
  return r.json();
}

async function send(){
  const txt = $("input").value.trim();
  if(!txt) return;
  $("input").value = "";
  const mode = $("mode").value;

  addMessage("user", txt);

  const r = await fetch("/api/chat", {
    method:"POST",
    headers: {"Content-Type":"application/json"},
    body: JSON.stringify({ message: txt, mode })
  });

  const data = await r.json().catch(()=>({}));
  if(!r.ok){
    addMessage("assistant", "Erro ao enviar mensagem.");
    return;
  }
  addMessage("assistant", data.reply || "(sem resposta)", data.sources || []);
}

$("send").addEventListener("click", send);
$("input").addEventListener("keydown", (e)=>{
  if(e.key === "Enter" && !e.shiftKey){
    e.preventDefault();
    send();
  }
});

$("btnLogout").addEventListener("click", async ()=>{
  await fetch("/api/logout", { method:"POST" });
  window.location.href="/login.html";
});

(async ()=>{
  const info = await me();
  if(!info) return;
  $("whoami").textContent = `${info.user.name} • ${info.user.email} • ${info.user.role}`;
  if(info.user.role === "admin"){
    $("adminLink").style.display = "inline-block";
  }

  addMessage("assistant", "Olá! Escolha 'Geral' ou 'Empresa' e faça sua pergunta.\n\nSe estiver em 'Empresa', ainda falta configurar a base interna (RAG).");
})();
