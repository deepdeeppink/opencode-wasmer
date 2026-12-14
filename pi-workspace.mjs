// Adapt the pinned pi-web checkout without editing its files. The picker must
// run before ensureNewSession() awaits RPC or browser user activation may expire.
export function piWorkspace() {
  const patches = [
    [
      "/hooks/useAgentSession.ts",
      'const isBashCommand = !images?.length && trimmedMessage.startsWith("!");',
      `
    if(!images?.length && trimmedMessage === "!mount"){
      if(agentRunningRef.current || bashRunningRef.current) {
        addNotice({type:"warning",message:"Wait for the current command to finish."})
        return
      }
      try {
        const message=await workspace.attach()
        addNotice({type:"success",message})
      }catch(error){
        if(error.name!=="AbortError")addNotice({type:"error",message:error.message})
      }
      return
    }
    const isBashCommand = !images?.length && trimmedMessage.startsWith("!");
  `,
    ],
    [
      "/components/ChatInput.tsx",
      't("chat.messagePlaceholder")',
      '(folderMounted ? t("chat.messagePlaceholder") : workspace.hint)',
    ],
    [
      "/components/FileExplorer.tsx",
      "const [treeRefreshKey, setTreeRefreshKey] = useState(0);",
      `
    const [treeRefreshKey, setTreeRefreshKey] = useState(0);
    useEffect(()=>{
      const refresh=()=>setTreeRefreshKey(key=>key+1)
      window.addEventListener("workspace-mounted",refresh)
      return ()=>window.removeEventListener("workspace-mounted",refresh)
    },[])
  `,
    ],
  ];
  return {
    name: "pi-workspace",
    enforce: "pre",
    transform(code, id) {
      for (const [suffix, anchor, replacement] of patches) {
        if (!id.endsWith("/upstream" + suffix)) continue;
        if (!code.includes(anchor))
          throw Error("pi-web integration needs updating: " + suffix);
        if (suffix.endsWith("ChatInput.tsx")) {
          const value = "const [value, setValue] = useState(";
          if (!code.includes(value)) throw Error("ChatInput state hook changed");
          code = code.replace(value, `const [folderMounted,setFolderMounted] = useState(Boolean(workspace.mounted))
            useEffect(()=>{
              const mounted=()=>setFolderMounted(true)
              window.addEventListener("workspace-mounted",mounted)
              return ()=>window.removeEventListener("workspace-mounted",mounted)
            },[])
            ` + value);
        }
        return (
          code.replace(anchor, replacement) +
          '\nimport {workspace} from "/workspace.js";'
        );
      }
    },
  };
}
