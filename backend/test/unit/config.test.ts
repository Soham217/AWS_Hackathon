import fs = require('fs');
import path = require('path');
import { describe, expect, it } from 'vitest';
import { loadConfig, parseDetectionConfig } from '../../src/utils/config';

const detection = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'config', 'detection.json'), 'utf8'));
const clone = () => structuredClone(detection);

describe('detection config validation', () => {
  it('accepts the shipped config/detection.json', () => {
    const parsed = parseDetectionConfig(detection);
    expect(parsed.bedrock?.modelId).toBe('us.amazon.nova-2-lite-v1:0');
    expect(parsed.bedrock?.temperature).toBe(0);
    expect(parsed.window).toEqual({ size: 5, requiredPasses: 3 });
  });

  it('rejects weights that do not sum to 1', () => {
    const bad = clone();
    bad.weights.face = 0.9;
    expect(() => parseDetectionConfig(bad)).toThrow(/weights/);
  });

  it('rejects requiredPasses larger than the window size', () => {
    const bad = clone();
    bad.window.requiredPasses = 6;
    expect(() => parseDetectionConfig(bad)).toThrow(/requiredPasses/);
  });

  it('rejects a missing key and names it', () => {
    const bad = clone();
    delete bad.matchThreshold;
    expect(() => parseDetectionConfig(bad)).toThrow(/matchThreshold/);
  });

  it('rejects a malformed securityEmail but allows empty', () => {
    const bad = clone();
    bad.securityEmail = 'not-an-email';
    expect(() => parseDetectionConfig(bad)).toThrow(/securityEmail/);
    expect(parseDetectionConfig({ ...clone(), securityEmail: '' }).securityEmail).toBe('');
  });

  it('loads and validates the real config directory', () => {
    const cfg = loadConfig();
    expect(cfg.aws.tables.cases).toBe('safehaven-cases');
    expect(cfg.aws.cognito.userPoolId).toMatch(/^us-east-1_/);
  });
});
