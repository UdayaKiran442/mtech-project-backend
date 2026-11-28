import connectToNeo4j from "../config/neo4j.config";
import { ConnectToNeo4jError, FetchFileImportsServiceError, FetchFileNodeDetailsServiceError, QueryNeo4jServiceError } from "../exceptions/neo4j.exceptions";
import type { IRepoContext, ISubModule } from "../types/types";

// biome-ignore lint/suspicious/noExplicitAny: <due to dynamic nature of query parameters, using any type for params>
export async function queryNeo4jService(query: string, params?: Record<string, any>) {
	try {
		const driver = await connectToNeo4j();
		const session = driver.session();
		await session.run(query, params);
		await session.close();
		await driver.close();
	} catch (error) {
		console.error("Error querying Neo4j database:", error);
		if (error instanceof ConnectToNeo4jError) {
			throw error;
		}
		throw new QueryNeo4jServiceError("Failed to query Neo4j database", { cause: (error as Error).message });
	}
}

export async function fetchFileImportsService(path: string) {
	try {
		const query = `MATCH (f:File {path: "${path}"})-[:IMPORTS*]-(other:File)
		RETURN other;`;
		const driver = await connectToNeo4j();
		const result = await driver.executeQuery(query);
		return result;
	} catch (error) {
		throw new FetchFileImportsServiceError("Failed to fetch file imports from Neo4j", { cause: (error as Error).message });
	}
}

export async function fetchFileNodeDetailsService(path: string) {
	try {
		const query = `MATCH (f:File {path: "${path}"}) RETURN f;`;
		const driver = await connectToNeo4j();
		const result = await driver.executeQuery(query);
		return result;
	} catch (error) {
		throw new FetchFileNodeDetailsServiceError("Failed to fetch file node details from Neo4j", { cause: (error as Error).message });
	}
}

export async function insertSubModulesNodeToNeo4jService(payload: { subModules: ISubModule[]; userId: string; workspaceId: string; repoContext: IRepoContext }) {
	try {
		console.log("Inserting")
		const query = `
		UNWIND $subModules AS subModule
		MERGE (s:SubModule {
            id: subModule.id,
            userId: $userId,
            workspaceId: $workspaceId,
            repoName: $repoName,
            branch: $branch
        }) 
		SET s += subModule
		`;
		await queryNeo4jService(query, {
			subModules: payload.subModules,
			userId: payload.userId,
			workspaceId: payload.workspaceId,
			repoName: payload.repoContext.repo,
			branch: payload.repoContext.branch,
		});
	} catch (error) {
		console.error("Error while inserting sub modules to neo4j", error);
	}
}
