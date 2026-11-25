window.__ModuleLoader__.load({ id: "dsh-plugin-company-quota", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client/index.ts
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);

// src/client/locales.ts
var NS = "company-quota";
var zh = {
  "nav": "\u516C\u53F8\u989D\u5EA6",
  "title": "\u516C\u53F8\u989D\u5EA6",
  "hint": "\u6BCF\u683C\u4E00\u5929\uFF1A\u53F3\u4E0A\u89D2\u4E3A\u65E5\u671F\uFF0C\u4E2D\u95F4\u662F\u5F53\u5929\u516C\u53F8\u7F51\u5173\u6D88\u8017\u7684 token \u6570\uFF0C\u5C0F\u5B57\u662F\u91D1\u989D\uFF08\u4F59\u989D\u5DEE\uFF09\uFF1B\u53EF\u7FFB\u6708\u3002",
  "loading": "\u6B63\u5728\u52A0\u8F7D\u989D\u5EA6\u2026",
  "error": "\u67E5\u8BE2\u5931\u8D25\uFF1A{error}",
  "noQuota": "\u989D\u5EA6\u4E0D\u53EF\u7528",
  "remaining": "\u5269\u4F59\u989D\u5EA6",
  "used": "\u672C\u6708\u5DF2\u7528",
  "reset": "{date} \u91CD\u7F6E",
  "today": "\u4ECA\u65E5\u6D88\u8017",
  "tokens": "{tokens} tokens",
  "account": "MIP \u8D26\u53F7 {id}",
  "refresh": "\u5237\u65B0",
  "refreshing": "\u5237\u65B0\u4E2D\u2026",
  "updated": "\u66F4\u65B0\u4E8E {time}",
  "monthTotal": "\u672C\u6708\u5408\u8BA1 {tokens} tokens \xB7 {cost}",
  "none": "\u6682\u65E0\u4F59\u989D\u5FEB\u7167\u4E0E\u7528\u91CF\u8BB0\u5F55\uFF08\u63D2\u4EF6\u8FD0\u884C\u540E\u6BCF\u5929\u81EA\u52A8\u7EDF\u8BA1\uFF09",
  "prev": "\u4E0A\u4E00\u6708",
  "next": "\u4E0B\u4E00\u6708",
  "weekdays": "\u4E00,\u4E8C,\u4E09,\u56DB,\u4E94,\u516D,\u65E5",
  "forecastEnd": "\u6309\u5F53\u524D\u5747\u503C {daily}/\u5929\uFF0C\u9884\u8BA1 {date} \u7528\u5B8C",
  "forecastLeft": "\u6309\u5F53\u524D\u5747\u503C {daily}/\u5929\uFF0C\u6708\u5E95\u9884\u8BA1\u5269\u4F59 {left}",
  "badgeEnd": "\u9884\u8BA1\u7528\u5B8C",
  "badgeLeft": "\u5269 {left}",
  "tooltip": "{date} \xB7 {tokens} tokens \xB7 {cost}",
  "modelsTitle": "\u53EF\u7528\u6A21\u578B",
  "modelsHint": "\u5355\u4EF7\u5355\u4F4D \xA5 / \u767E\u4E07 tokens\uFF1B\u4E0A\u4E0B\u6587\u662F\u5355\u6B21\u6700\u591A\u80FD\u5E26\u7684 token \u6570\u3002",
  "modelsLoading": "\u6B63\u5728\u83B7\u53D6\u6A21\u578B\u4EF7\u76EE\u8868\u2026",
  "modelsError": "\u6A21\u578B\u4EF7\u76EE\u8868\u83B7\u53D6\u5931\u8D25\uFF1A{error}",
  "modelsEmpty": "\u516C\u53F8\u7F51\u5173\u6682\u672A\u516C\u5E03\u53EF\u7528\u6A21\u578B",
  "modelsUpdated": "\u4EF7\u76EE\u66F4\u65B0\u4E8E {time}",
  "modelName": "\u6A21\u578B",
  "modelContext": "\u4E0A\u4E0B\u6587",
  "modelInput": "\u8F93\u5165",
  "modelOutput": "\u8F93\u51FA",
  "modelCache": "\u7F13\u5B58\u8BFB",
  "modelAbility": "\u80FD\u529B",
  "abilityVision": "\u89C6\u89C9",
  "abilityReasoning": "\u63A8\u7406"
};
var en = {
  "nav": "Company Quota",
  "title": "Company Quota",
  "hint": "One cell per day: the date in the corner, company-gateway tokens consumed that day in the middle, spend (balance difference) underneath; months can be paged.",
  "loading": "Loading quota\u2026",
  "error": "Query failed: {error}",
  "noQuota": "Quota unavailable",
  "remaining": "Remaining",
  "used": "Used this month",
  "reset": "resets {date}",
  "today": "Today",
  "tokens": "{tokens} tokens",
  "account": "MIP account {id}",
  "refresh": "Refresh",
  "refreshing": "Refreshing\u2026",
  "updated": "Updated {time}",
  "monthTotal": "Month total {tokens} tokens \xB7 {cost}",
  "none": "No balance snapshots or usage records yet (the plugin samples them daily once it runs)",
  "prev": "Previous month",
  "next": "Next month",
  "weekdays": "Mon,Tue,Wed,Thu,Fri,Sat,Sun",
  "forecastEnd": "At the current {daily}/day, projected to run out on {date}",
  "forecastLeft": "At the current {daily}/day, about {left} left at month end",
  "badgeEnd": "runs out",
  "badgeLeft": "left {left}",
  "tooltip": "{date} \xB7 {tokens} tokens \xB7 {cost}",
  "modelsTitle": "Available models",
  "modelsHint": "Prices are CNY per million tokens; context is the most tokens one request can carry.",
  "modelsLoading": "Loading the model price list\u2026",
  "modelsError": "Failed to load the model price list: {error}",
  "modelsEmpty": "The company gateway publishes no models yet",
  "modelsUpdated": "Prices updated {time}",
  "modelName": "Model",
  "modelContext": "Context",
  "modelInput": "Input",
  "modelOutput": "Output",
  "modelCache": "Cache read",
  "modelAbility": "Ability",
  "abilityVision": "Vision",
  "abilityReasoning": "Reasoning"
};

// src/client/index.ts
var inject = ["locale"];
function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-plugin-company-quota: dictionaries");
}
return module.exports; } });
