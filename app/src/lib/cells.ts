/** A plain-language line for a standard-cell family name such as `nand2` or `dfxtp`. */
export function describeCell(name: string): string {
  const n = name.toLowerCase();
  const rules: [RegExp, string][] = [
    [/^(clk)?inv|^einv/, 'Inverter: turns 1 into 0 and 0 into 1'],
    [/^(clk|dly)?buf|^dlygate|^clkdlybuf|^dlymetal/, 'Buffer: repeats a signal to make it stronger or later'],
    [/^s?d(f|l)?f|^dfxtp|^dfrtp|^dfstp|^dfbbp|^sdf|^edf|^dfrbp/, 'Flip-flop: remembers one bit between clock ticks'],
    [/^dl[xr]|latch/, 'Latch: holds a bit while its enable is off'],
    [/^mux/, 'Multiplexer: passes on one of its inputs'],
    [/^xnor/, 'XNOR: 1 when its inputs match'],
    [/^xor/, 'XOR: 1 when its inputs differ'],
    [/^nand/, 'NAND: 0 only when every input is 1'],
    [/^nor/, 'NOR: 1 only when every input is 0'],
    [/^and/, 'AND: 1 only when every input is 1'],
    [/^or/, 'OR: 1 when any input is 1'],
    [/^(fa|ha|maj)/, 'Adder: adds bits and produces a carry'],
    [/^(conb|tie)/, 'Constant: a fixed 0 or 1'],
    [/^[ao]\d+/, 'Compound gate: several ANDs and ORs in one cell'],
    [/^diode|^antenna/, 'Protection diode'],
  ];
  return rules.find(([pattern]) => pattern.test(n))?.[1] ?? 'Standard cell';
}
