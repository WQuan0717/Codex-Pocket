import {home,base,env} from './fixture.mjs';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFileSync,writeFileSync} from 'node:fs';
// No remote control or account. The test model speaks Responses on loopback.
assert(/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(base)&&home===env.CODEX_HOME&&home!==process.env.CODEX_HOME);
const catalog=join(home,'models.json'),cfg=join(home,'config.toml');
const model={slug:'local-test',base_instructions:'This is an isolated test model.',display_name:'Local Test',description:null,supported_reasoning_levels:[],
 shell_type:'unified_exec',visibility:'list',supported_in_api:true,priority:1,default_reasoning_summary:'auto',
 support_verbosity:false,truncation_policy:{mode:'bytes',limit:10000},supports_image_detail_original:false,
 experimental_supported_tools:['send_user_message_async','request_user_input_async','send_message_to_user_async']};
writeFileSync(catalog,JSON.stringify({models:[model]}));
writeFileSync(cfg,'model_catalog_json='+JSON.stringify(catalog)+'\nchatgpt_base_url="'+base+'/"\n'+readFileSync(cfg,'utf8')+'plugins=false\nsend_message_to_user_async=true\n');
export * from './fixture.mjs';
