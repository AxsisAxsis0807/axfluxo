import { expect, it } from "vitest";
import { emptyShowcaseTime, formatShowcaseTime, parseShowcaseTime, resolveShowcaseTime } from "../../src/domain/video/showcase-time";
it("supports short entry and optional milliseconds", () => {
  expect(emptyShowcaseTime).toEqual({ start: "0:00", end: "" });
  for (const [value, expected] of [["37",37],["0:37",37],["1:25",85],["0:37.500",37.5],["0:37:500",37.5],[" 1:02.5 ",62.5]] as const)
    expect(parseShowcaseTime(value)).toBe(expected);
  for (const value of ["","-1","1:60","1:","1e3","NaN","0:01.1234","1:2:3:4","1.2.3"])
    expect(parseShowcaseTime(value)).toBeUndefined();
  expect(formatShowcaseTime(37)).toBe("0:37");
  expect(formatShowcaseTime(85.125)).toBe("1:25.125");
});
it("keeps incomplete and invalid ranges out of reservations", () => {
  expect(resolveShowcaseTime(emptyShowcaseTime,100)).toEqual({status:"blank"});
  expect(resolveShowcaseTime({start:"0:00",end:"37"},100)).toEqual({status:"ready",start:0,end:37});
  for (const draft of [{start:"",end:"37"},{start:"0:40",end:"37"},{start:"0",end:"101"},{start:"2",end:"2"},{start:"0",end:"0.001"}])
    expect(resolveShowcaseTime(draft,100)).toEqual({status:"invalid"});
  expect(resolveShowcaseTime({start:"0",end:"100"},100)).toEqual({status:"ready",start:0,end:100});
});
