/**
 * 把模型里用户填的文字写成单行数据，供拼进给智能体看的文本块。
 *
 * 换行写成 `\n`、`<` 写成 `&lt;`：名称或显示名里的内容不能另起一行，也写不出 `</model_state>`
 * 这样的标签来冒充块的结尾，后面的话就不会被当成块外的指令。
 */
export function inlineText(value: string): string {
  return value.replace(/\r\n|[\n\v\f\r\u0085\u2028\u2029]/g, '\\n').replaceAll('<', '&lt;');
}
