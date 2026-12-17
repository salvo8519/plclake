import { describe, expect, it } from 'vitest';
import { findMachineIdOwner, nextFreeMachineId } from '../src/utils/machineIds.ts';

describe('Machine ids of the plant connections', () => {
  const connections = [
    { id: 'c1', name: 'Press', machineId: 'M-01' },
    { id: 'c3', name: 'Oven', machineId: 'M-03' },
    { id: 'c4', name: 'Meter', machineId: 'M-04' },
  ];

  it('finds the other connection that uses an id, ignoring case and spaces', () => {
    expect(findMachineIdOwner(' m-03 ', connections)?.id).toBe('c3');
    expect(findMachineIdOwner('M-03', connections, 'c3')).toBeUndefined();
    expect(findMachineIdOwner('M-02', connections)).toBeUndefined();
    expect(findMachineIdOwner('  ', connections)).toBeUndefined();
  });

  it('proposes the first free id, also after a deletion', () => {
    // The console used to propose "M-0" + (count + 2): with these 3 connections M-05, and after
    // deleting one M-04, an id already in use.
    expect(nextFreeMachineId(connections)).toBe('M-02');
    expect(nextFreeMachineId(connections.filter((c) => c.id !== 'c1'))).toBe('M-01');
    expect(nextFreeMachineId([])).toBe('M-01');
  });
});
