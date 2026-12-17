package com.murphyslaws.data.repository

import com.murphyslaws.data.remote.ApiService
import com.murphyslaws.data.remote.dto.VoteRequest
import com.murphyslaws.data.remote.dto.VoteResponse
import com.murphyslaws.domain.model.Law
import com.murphyslaws.domain.model.LawOfDay
import com.murphyslaws.domain.repository.LawRepository
import javax.inject.Inject

class LawRepositoryImpl @Inject constructor(
    private val apiService: ApiService
) : LawRepository {

    override suspend fun getLawOfTheDay(): LawOfDay {
        val response = apiService.getLawOfTheDay()
        return LawOfDay(
            law = Law(
                id = response.law.id,
                text = response.law.text,
                title = response.law.title,
                upvotes = response.law.upvotes,
                downvotes = response.law.downvotes,
                createdAt = response.law.createdAt,
                slug = response.law.slug
            ),
            date = response.date
        )
    }

    override suspend fun getLaws(limit: Int, offset: Int): Result<List<Law>> {
        return searchLaws("", limit, offset)
    }
    
    override suspend fun searchLaws(query: String, limit: Int, offset: Int): Result<List<Law>> {
        return try {
            val response = apiService.searchLaws(query, limit, offset)
            val laws = response.data.map { lawDto ->
                Law(
                    id = lawDto.id,
                    text = lawDto.text,
                    title = lawDto.title,
                    upvotes = lawDto.upvotes,
                    downvotes = lawDto.downvotes,
                    createdAt = lawDto.createdAt,
                    slug = lawDto.slug
                )
            }
            Result.success(laws)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    
    override suspend fun voteLaw(lawId: Int, voteType: String): Result<VoteResponse> {
        return try {
            val response = apiService.voteLaw(lawId, VoteRequest(voteType))
            Result.success(response)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    
    override suspend fun unvoteLaw(lawId: Int): Result<VoteResponse> {
        return try {
            val response = apiService.unvoteLaw(lawId)
            Result.success(response)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    override suspend fun submitLaw(text: String, title: String?, name: String?, email: String?): Result<Unit> {
        return try {
            apiService.submitLaw(
                com.murphyslaws.data.remote.dto.SubmitLawRequest(
                    text = text,
                    title = title,
                    authorName = name,
                    authorEmail = email
                )
            )
            Result.success(Unit)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
}
