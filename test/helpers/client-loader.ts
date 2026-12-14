/// <reference types="node" />
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

export function registerClientLoader() {
  const native =
    'export const View="View",Text="Text",Pressable="Pressable",ActivityIndicator="ActivityIndicator";';
  const ui =
    'export const ScrollView="ScrollView",TextInput="TextInput",Icon="Icon",Markdown="Markdown"; export const useToast=()=>({show(){},error(){}});export const copyText=async()=>{};export const Modal=Object.assign(({children})=>children,{Content:"ModalContent"});';
  const client = `
    const agent={id:"chat",workspaceId:null,title:"Test chat",provider:"test",status:"idle",background:false,lastActivityAt:"2026-12-01"};
    const paseo={projects:{list:async()=>({projects:[]})},agents:{ref:()=>({send:async()=>{}})},providers:{snapshot:async()=>({entries:[]}),subscribe:()=>()=>{}}};
    export const useRpc=(rpc)=>async(input)=>globalThis.__clientRpc?.(rpc,input)??({status:"ok",host:"gitlab.example.com",project:null,issues:[],epics:[],warnings:[]});
    export const useSettings=()=>({status:"ready",values:globalThis.__clientSettings??{host:"gitlab.example.com",glabPath:""}});
    export const openExternalUrl=async()=>{};
    export const usePaseo=()=>paseo;
    export const useAgents=(options)=>options.where(agent)?[agent]:[];
    export const useAgent=(id,selector)=>selector?selector(agent):agent;
    export const useWorkspace=()=>null;
    export const useComposers=()=>[];
  `;
  const sources: Record<string, string> = {
    "react-native": native,
    "@getpaseo/plugin/client/ui": ui,
    "@getpaseo/plugin/client": client,
  };
  return registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "./send-to-chat")
        return {
          url:
            "data:text/javascript," +
            encodeURIComponent("export const SendToChat=()=>null;"),
          shortCircuit: true,
        };
      if (sources[specifier])
        return {
          url: "data:text/javascript," + encodeURIComponent(sources[specifier]),
          shortCircuit: true,
        };
      if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
        const url = new URL(specifier, context.parentURL);
        const path = fileURLToPath(url);
        if (!existsSync(path))
          for (const extension of [".ts", ".tsx"])
            if (existsSync(path + extension))
              return {
                url: pathToFileURL(path + extension).href,
                shortCircuit: true,
              };
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (
        url.startsWith("file:") &&
        (url.endsWith(".ts") || url.endsWith(".tsx"))
      ) {
        const source = ts.transpileModule(
          readFileSync(fileURLToPath(url), "utf8"),
          {
            compilerOptions: {
              target: ts.ScriptTarget.ES2022,
              module: ts.ModuleKind.ESNext,
              jsx: ts.JsxEmit.ReactJSX,
            },
          },
        ).outputText;
        return { source, format: "module", shortCircuit: true };
      }
      return next(url, context);
    },
  });
}
