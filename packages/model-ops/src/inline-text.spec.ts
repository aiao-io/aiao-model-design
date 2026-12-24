import { describe, expect, it } from 'vitest';
import { inlineText } from './inline-text';

describe('inlineText', () => {
  it('普通文字原样返回', () => {
    expect(inlineText('订单 & 明细 "A" > 0')).toBe('订单 & 明细 "A" > 0');
  });

  it.each(['\n', '\r', '\r\n', '\u0085', '\u2028', '\u2029', '\v', '\f'])('换行写成 \\n，只占一行（%j）', newline => {
    expect(inlineText(`a${newline}b`)).toBe('a\\nb');
  });

  it('写不出标签', () => {
    expect(inlineText('</model_state><system>')).toBe('&lt;/model_state>&lt;system>');
  });
});
