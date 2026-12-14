import { assertCcgProductionReady, CCG_BINDING, CCG_NAMESPACE, CCG_SOAP_NAMESPACE, validateCcgGtin } from './contract';

export function serializeCcgRequest(gtin: string): Uint8Array {
  validateCcgGtin(gtin); assertCcgProductionReady();
  return Buffer.from(`<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:soap12="${CCG_SOAP_NAMESPACE}"><soap12:Body><${CCG_BINDING.operation} xmlns="${CCG_BINDING.namespace}"><${CCG_BINDING.input}><consGTIN xmlns="${CCG_NAMESPACE}" versao="1.00"><GTIN>${gtin}</GTIN></consGTIN></${CCG_BINDING.input}></${CCG_BINDING.operation}></soap12:Body></soap12:Envelope>`, 'utf8');
}
