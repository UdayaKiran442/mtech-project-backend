import { and, eq, ilike } from "drizzle-orm";
import { AddParsedRepoToDBError, FetchRepoFilesFromDBError, InsertRepoFileToDBError, SearchRepoFileInDBError } from "../exceptions/github.exceptions";
import type { ICheckIfRepoParsedSchema, IParsedRepositorySchema } from "../routes/v1/github.route";
import type { ISearchFilesSchema } from "../routes/v1/search.route";
import db from "./db";
import { parsedRepoFiles, parsedRepos } from "./schema";

export async function fetchRepoFilesFromDB(payload: ICheckIfRepoParsedSchema) {
	try {
		return await db
			.select()
			.from(parsedRepos)
			.where(
				and(
					eq(parsedRepos.repoName, payload.repoName),
					eq(parsedRepos.branch, payload.branch),
					eq(parsedRepos.userId, payload.userId),
					eq(parsedRepos.workspaceId, payload.workspaceId),
					eq(parsedRepos.owner, payload.owner),
				),
			);
	} catch (error) {
		throw new FetchRepoFilesFromDBError("Failed to check if repository is parsed in DB", { cause: (error as Error).message });
	}
}

export async function addParsedRepoToDB(payload: IParsedRepositorySchema) {
	try {
		const insertPayload = {
			repoName: payload.repoName,
			branch: payload.branch,
			userId: payload.userId,
			owner: payload.owner,
			workspaceId: payload.workspaceId,
			createdAt: new Date(),
		};
		const [newRepo] = await db.insert(parsedRepos).values(insertPayload).returning();
		return newRepo;
	} catch (error) {
		throw new AddParsedRepoToDBError("Failed to add parsed repository to DB", { cause: (error as Error).message });
	}
}

export async function insertRepoFileToDB(payload: { parsedRepoId: number; filePath: string; fileName: string }) {
	try {
		const insertPayload = {
			parsedRepoId: payload.parsedRepoId,
			filePath: payload.filePath,
			fileName: payload.fileName,
			createdAt: new Date(),
		};
		await db.insert(parsedRepoFiles).values(insertPayload);
		return insertPayload;
	} catch (error) {
		throw new InsertRepoFileToDBError("Failed to insert repository file to DB", { cause: (error as Error).message });
	}
}

export async function searchRepoFileInDB(payload: ISearchFilesSchema) {
	try {
		return await db
			.select({
				repoName: parsedRepos.repoName,
				branch: parsedRepos.branch,
				fileName: parsedRepoFiles.fileName,
				filePath: parsedRepoFiles.filePath,
				createdAt: parsedRepoFiles.createdAt,
				userId: parsedRepos.userId,
				parsedRepoId: parsedRepos.parsedRepoId,
				workspaceId: parsedRepos.workspaceId,
				owner: parsedRepos.owner,
			})
			.from(parsedRepoFiles)
			.where(
				and(
					ilike(parsedRepoFiles.fileName, `%${payload.searchString}%`),
					eq(parsedRepos.repoName, payload.repoName),
					eq(parsedRepos.branch, payload.branch),
					eq(parsedRepos.userId, payload.userId),
					eq(parsedRepos.workspaceId, payload.workspaceId),
					eq(parsedRepos.owner, payload.owner),
				),
			)
			.leftJoin(parsedRepos, eq(parsedRepoFiles.parsedRepoId, parsedRepos.parsedRepoId));
	} catch (error) {
		throw new SearchRepoFileInDBError("Failed to search repository file in DB", { cause: (error as Error).message });
	}
}
