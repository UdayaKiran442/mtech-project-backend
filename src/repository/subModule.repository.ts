import { and, eq, ilike } from "drizzle-orm";
import { FetchRepoSubModulesFromDBError, InsertSubModuleToDBError, SearchSubModulesInDBError } from "../exceptions/subModules.exceptions";
import type { ISearchFilesSchema } from "../routes/v1/search.route";
import type { ISubModuleType } from "../types/types";
import db from "./db";
import { parsedRepos, subModules } from "./schema";

export async function insertSubModuleToDB(payload: { parsedRepoId: number; filePath: string; moduleName: string; moduleType: ISubModuleType }) {
	try {
		await db.insert(subModules).values(payload);
	} catch (error) {
		throw new InsertSubModuleToDBError("Failed to insert sub modules in db", { cause: (error as Error).message });
	}
}

export async function fetchRepoSubModulesFromDB(parsedRepoId: number) {
	try {
		return await db.select().from(subModules).where(eq(subModules.parsedRepoId, parsedRepoId));
	} catch (error) {
		throw new FetchRepoSubModulesFromDBError("Failed to fetch sub modules from db", { cause: (error as Error).message });
	}
}

export async function searchSubModulesInDB(payload: ISearchFilesSchema) {
	try {
		return await db
			.select({
				subModuleId: subModules.subModuleId,
				repoName: parsedRepos.repoName,
				branch: parsedRepos.branch,
				subModuleName: subModules.moduleName,
				subModulePath: subModules.filePath,
				moduleType: subModules.moduleType,
				createdAt: subModules.createdAt,
				userId: parsedRepos.userId,
				parsedRepoId: parsedRepos.parsedRepoId,
				workspaceId: parsedRepos.workspaceId,
				owner: parsedRepos.owner,
			})
			.from(subModules)
			.where(and(ilike(subModules.moduleName, `%${payload.searchString}%`), eq(parsedRepos.repoName, payload.repoName), eq(parsedRepos.branch, payload.branch), eq(parsedRepos.workspaceId, payload.workspaceId), eq(parsedRepos.owner, payload.owner), eq(parsedRepos.userId, payload.userId)))
			.leftJoin(parsedRepos, eq(subModules.parsedRepoId, parsedRepos.parsedRepoId));
	} catch (error) {
		throw new SearchSubModulesInDBError("Failed to search sub modules in db", { cause: (error as Error).message });
	}
}
