import { AsyncLocalStorage } from 'node:async_hooks';
export const requestContext = new AsyncLocalStorage();

// Applies to root reads AND Mongoose population queries within a public request.
export function publicReadPlugin(schema) {
  schema.pre(['find', 'findOne', 'countDocuments'], function () {
    if (!requestContext.getStore()?.publicCatalog) return;
    const required = { isActive: true };
    if (schema.path('status')) required.status = 'published';
    if (schema.path('deletedAt')) required.deletedAt = null;
    this.setQuery({ $and: [this.getFilter(), required] });
    if (schema.path("auditHistory") && !this.selectedInclusively()) this.select("-auditHistory -createdBy -updatedBy");
    this.maxTimeMS(5000);
  });
}
